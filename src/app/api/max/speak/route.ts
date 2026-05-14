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
// AUTH / ABUSE NOTE: this route is currently OPEN. Any visitor
// to the Sigma site can POST arbitrary text and consume your
// ElevenLabs quota. The MAX_TEXT_LENGTH cap is the only
// mitigation right now — for production traffic, wire this
// through your existing auth middleware so only logged-in
// users can call it, and consider a per-user / per-IP rate
// limit. (Out of scope for this change; flagging so it doesn't
// get forgotten.)

import { NextResponse, type NextRequest } from "next/server";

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

export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<Response> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  // Log key presence WITHOUT leaking the key itself. Length and
  // a 4-char prefix is enough to confirm "yes a key is loaded
  // and it matches what I put in .env.local" vs "the env var
  // didn't load — restart dev server".
  console.log("[/api/max/speak] request received", {
    hasApiKey: !!apiKey,
    apiKeyLength: apiKey?.length ?? 0,
    apiKeyPrefix: apiKey ? apiKey.slice(0, 4) + "…" : null,
    voiceId: VOICE_ID,
    modelId: MODEL_ID,
  });
  if (!apiKey) {
    console.log(
      "[/api/max/speak] returning 503 — ELEVENLABS_API_KEY missing. " +
        "Check .env.local and restart the dev server."
    );
    return NextResponse.json(
      {
        error: "Voice service not configured",
        hint: "ELEVENLABS_API_KEY not found in process.env. Make sure it's in .env.local and that the dev server was restarted after adding it.",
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
    console.log("[/api/max/speak] cache HIT", {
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

  console.log("[/api/max/speak] cache MISS — calling ElevenLabs", {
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
    // Surface a trimmed detail string so we can tell from the
    // client whether the failure was auth (401), quota (429), or
    // a model/voice mismatch (4xx). Keep payload small.
    const detail = await elResponse.text().catch(() => "");
    console.log("[/api/max/speak] ElevenLabs returned non-OK", {
      upstreamStatus: elResponse.status,
      upstreamStatusText: elResponse.statusText,
      detail: detail.slice(0, 500),
    });
    return NextResponse.json(
      {
        error: "ElevenLabs request failed",
        upstream_status: elResponse.status,
        detail: detail.slice(0, 500),
      },
      { status: 502 }
    );
  }

  const audio = await elResponse.arrayBuffer();
  console.log("[/api/max/speak] ElevenLabs returned OK", {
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

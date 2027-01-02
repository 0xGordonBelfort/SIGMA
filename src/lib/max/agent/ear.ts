// What was said into the held button, made out by ElevenLabs (the same account his voice
// comes from).
//
// It says how sure it is of every word. A yes moves money, so it only counts where it was
// heard well; what was hardly heard at all is asked for again, never guessed
// (GitHub #166: "low confidence = ask again").

import "server-only";

const URL = "https://api.elevenlabs.io/v1/speech-to-text";
const MODEL = "scribe_v3";
const WAIT_MS = 15_000;
/** Below this, all in all, nobody knows what was said. */
const LEAST = 0.45;
/** And below this, one word is not enough to say yes with. */
const SURE = 0.6;

export type Heard =
  /** `sure`: every word of it was heard well. */
  | { text: string; sure: boolean }
  /** There was nothing to make out. */
  | "nothing"
  /** It can't listen: no key, one that may not, or too much at once. The phone's own ear
   *  takes over. */
  | "deaf";

export const canHear = (): boolean => !!process.env.ELEVENLABS_API_KEY?.trim();

interface Word {
  type?: string;
  text?: string;
  logprob?: number;
}

/** How sure it is of each word, 0 to 1. */
const chances = (words: readonly Word[]): number[] =>
  words.flatMap((w) => (w.type === "word" && typeof w.logprob === "number" ? [Math.exp(Math.min(0, w.logprob))] : []));

export async function hear(audio: Blob): Promise<Heard> {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) return "deaf";
  const form = new FormData();
  form.set("model_id", MODEL);
  form.set("file", audio, "held");
  // No "(laughs)", and no "um".
  form.set("tag_audio_events", "false");
  form.set("no_verbatim", "true");
  let res: Response;
  let answer: { text?: unknown; words?: unknown } | null;
  try {
    res = await fetch(URL, { method: "POST", headers: { "xi-api-key": key }, body: form, cache: "no-store", signal: AbortSignal.timeout(WAIT_MS) });
    answer = (await res.json().catch(() => null)) as typeof answer;
  } catch (e) {
    console.error("[max] the ear did not answer:", e instanceof Error ? e.name : typeof e);
    return "deaf";
  }
  if (!res.ok) {
    console.error(`[max] the ear answered ${res.status}`);
    // A recording it can't read says nothing about the next one.
    return res.status === 400 || res.status === 422 ? "nothing" : "deaf";
  }
  const text = typeof answer?.text === "string" ? answer.text.trim() : "";
  if (!/[\p{L}\p{N}]/u.test(text)) return "nothing";
  const each = chances(Array.isArray(answer?.words) ? (answer.words as Word[]) : []);
  if (each.length === 0) return { text, sure: false };
  if (each.reduce((n, p) => n + p, 0) / each.length < LEAST) return "nothing";
  return { text, sure: each.every((p) => p >= SURE) };
}

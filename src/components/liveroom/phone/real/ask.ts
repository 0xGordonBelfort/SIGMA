// What is done in a real room, asked of its server. What that refuses is said in a line, and
// nothing in the room stands as done.

import { PINS_FULL } from "@/lib/streams/pins";
import { toast } from "@/lib/ui/toast";

const FULL = "The stage is full. Take somebody off first";
const HOSTS_ALONE = "Only the host can do that";
const REFUSALS: Readonly<Record<string, string>> = {
  MAX_HOSTS_REACHED: FULL,
  STAGE_FULL: FULL,
  ALREADY_HOST: "They're on stage already",
  ALREADY_RESOLVED: "That one has its answer already",
  STAGE_CHANGED: "The stage has just changed. Try again",
  USER_NOT_FOUND: "That account is gone",
  PINS_FULL,
  POST_NOT_FOUND: "That post is gone",
  NOT_ON_STAGE: "You're not on stage any more",
  STREAM_NOT_LIVE: "The live room has ended",
  FORBIDDEN: HOSTS_ALONE,
  CREATOR_ONLY: HOSTS_ALONE,
  CANNOT_MODERATE_COHOST: HOSTS_ALONE,
  UNAUTHORIZED: "Sign in again to do that",
  RATE_LIMITED: "That was too quick. Try again in a moment",
};

/** What it answered, or why not: its own code, or none when nothing came back. */
export type Said<T> = { ok: true; answer: T } | { ok: false; code: string | null };

export async function send<T extends object>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body: object | null): Promise<Said<T>> {
  try {
    const res = await fetch(path, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const answer = (await res.json().catch(() => ({}))) as T & { error?: unknown };
    return res.ok ? { ok: true, answer } : { ok: false, code: typeof answer.error === "string" ? answer.error : null };
  } catch {
    return { ok: false, code: null };
  }
}

export const refuse = (code: string | null, otherwise: string) => toast((code && REFUSALS[code]) || otherwise);

/** Its answer, or null, and that is said: `otherwise` where the refusal has no words of its own. */
export async function ask<T extends object>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body: object | null, otherwise: string): Promise<T | null> {
  const said = await send<T>(method, path, body);
  if (said.ok) return said.answer;
  refuse(said.code, otherwise);
  return null;
}

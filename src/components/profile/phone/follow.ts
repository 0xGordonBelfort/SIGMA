// Following somebody from the phone's profile: the one route that does it
// (/api/users/[username]/follow), and what is said when it says no.

import { useSyncExternalStore } from "react";
import { practiceOn } from "@/components/token/phone/practice";
import type { NotifyOn } from "./types";

// Whoever is followed in one place is followed in every other that was read before: their page,
// their drawer, a list they stand in.
let done: ReadonlyMap<string, boolean> = new Map();
const listeners = new Set<() => void>();
const keyOf = (username: string) => username.replace(/^@/, "").toLowerCase();

export function noteFollow(username: string, on: boolean): void {
  done = new Map(done).set(keyOf(username), on);
  for (const l of listeners) l();
}

const NOTHING_YET: ReadonlyMap<string, boolean> = new Map();

/** Whether somebody is followed, as the reader left it in this visit. Undefined: not touched. */
export function useFollowNotes(): (username: string) => boolean | undefined {
  const notes = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => done,
    () => NOTHING_YET
  );
  return (username) => notes.get(keyOf(username));
}

export function followWords(status: number, code?: string): string {
  if (status === 429) return "Slow down a moment, then try again.";
  if (code === "PROFILE_PRIVATE") return "This account is private and isn't taking new followers.";
  if (code === "BLOCKED") return "You can't follow this account.";
  if (code === "NOT_FOLLOWING") return "Follow them first.";
  if (status === 404) return "That account can't be followed.";
  if (status === 401) return "You're signed out. Sign in first.";
  return "That didn't save. Try again.";
}

async function ask(username: string, init: RequestInit): Promise<string | null> {
  // On a practice run nobody is followed: it is only drawn.
  if (practiceOn()) return null;
  try {
    const res = await fetch(`/api/users/${encodeURIComponent(username)}/follow`, init);
    if (res.ok) return null;
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return followWords(res.status, body.error);
  } catch {
    return "Couldn't reach Sigma. Check your connection and try again.";
  }
}

/** Null when it is done; else why not. */
export const setFollow = (username: string, on: boolean) => ask(username, { method: on ? "POST" : "DELETE" });

export const setBell = (username: string, notifyOn: NotifyOn) =>
  ask(username, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ notifyOn }) });

"use client";

// Starting a conversation: with one person, or a group of several. The New Message window and the
// phone's drawer (./phone/NewMessage) start it the same way.

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Person } from "./usePeoplePicker";

/** What `creating` says while a group is made. */
export const GROUP = "__group__";

export function useStartChat(onStarted: () => void) {
  const router = useRouter();
  /** Whose conversation is being started: their id, or GROUP. */
  const [creating, setCreating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start(who: string, body: { userId: string } | { userIds: string[]; title?: string }, refused: string) {
    if (creating) return;
    setCreating(who);
    setError(null);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      const id: string | undefined = data?.conversation?.id;
      if (res.ok && id) {
        onStarted();
        router.push(`/messages/${id}`);
        return;
      }
    } catch {
      /* fall through to the shared error state */
    }
    setError(refused);
    setCreating(null);
  }

  return {
    creating,
    error,
    openDM: (u: Person) => start(u.id, { userId: u.id }, `Couldn't start a conversation with @${u.username}. Try again.`),
    createGroup: (people: readonly Person[], title: string) => start(GROUP, { userIds: people.map((u) => u.id), title: title.trim() || undefined }, "Couldn't create the group. Try again."),
  };
}

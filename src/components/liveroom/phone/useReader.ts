"use client";

// Whoever reads, as the room shows them: their name, their picture and their marks.

import { useEffect, useMemo, useState } from "react";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { useRead } from "@/components/token/phone/useRead";
import { marksOf } from "./marks";
import type { Reader } from "./roomDesk";

const NONE: readonly UserBadge[] = [];
const kept = new Map<string, Promise<readonly UserBadge[]>>();

/** The app's one read of a person's badges, asked once per name. */
function badgesOf(username: string): Promise<readonly UserBadge[]> {
  let read = kept.get(username);
  if (!read) {
    read = fetch("/api/badges/by-handle", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handles: [username] }) })
      .then((r) => (r.ok ? (r.json() as Promise<{ badges?: Record<string, UserBadge[]> }>) : null))
      .then((d) => d?.badges?.[username.toLowerCase()] ?? NONE)
      // Without an answer they wear none this time.
      .catch(() => {
        kept.delete(username);
        return NONE;
      });
    kept.set(username, read);
  }
  return read;
}

/** Null until it is known who reads. */
export function useReader(): Reader | null {
  const { data } = useRead<{ user?: { username: string; displayName: string | null; avatarUrl: string | null } }>("/api/me");
  const user = data?.user;
  const username = user?.username;
  const [badges, setBadges] = useState(NONE);
  useEffect(() => {
    if (!username) return;
    let on = true;
    void badgesOf(username).then((b) => {
      if (on) setBadges(marksOf(b));
    });
    return () => {
      on = false;
    };
  }, [username]);
  return useMemo(() => (user ? { username: user.username, displayName: user.displayName ?? null, avatarUrl: user.avatarUrl, badges } : null), [user, badges]);
}

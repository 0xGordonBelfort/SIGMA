"use client";

// Whoever reads, as the room shows them: their name, their picture and their marks.

import { useMemo } from "react";
import { useRead } from "@/components/token/phone/useRead";
import type { Reader } from "./roomDesk";
import { useMarks } from "./useMarks";

/** Null until it is known who reads. */
export function useReader(): Reader | null {
  const { data } = useRead<{ user?: { username: string; displayName: string | null; avatarUrl: string | null } }>("/api/me");
  const user = data?.user;
  const username = user?.username;
  const marksOf = useMarks(useMemo(() => (username ? [username] : []), [username]));
  return useMemo(() => (user ? { username: user.username, displayName: user.displayName ?? null, avatarUrl: user.avatarUrl, badges: marksOf(user.username) } : null), [user, marksOf]);
}

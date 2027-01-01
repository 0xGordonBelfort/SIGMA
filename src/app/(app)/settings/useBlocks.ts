"use client";

// Settings → Blocked accounts, without its looks: the list, and letting somebody off it. The
// desktop's popup (BlockedAccountsRow.tsx) and the phone's drawer
// (components/settings/phone/Blocked.tsx) draw the same one.

import { useCallback, useEffect, useState } from "react";

export interface BlockRow {
  id: string;
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
}

/** `ask` is what an unblock is sent with: a practice run on the phone hands in one that sends
 *  nothing. */
export function useBlocks(ask: typeof fetch = fetch) {
  // null = still loading.
  const [blocks, setBlocks] = useState<BlockRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/me/blocks")
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error ?? `Load failed (${res.status})`);
        }
        return res.json();
      })
      .then((data) => {
        if (!cancelled) setBlocks(data.blocks ?? []);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [turn]);

  const reload = useCallback(() => {
    setError(null);
    setTurn((n) => n + 1);
  }, []);

  /** Off the list at once, and back on it when it could not be saved. */
  async function unblock(username: string): Promise<boolean> {
    const prev = blocks;
    setBlocks((bs) => (bs ?? []).filter((b) => b.user.username !== username));
    const res = await ask(`/api/users/${username}/block`, {
      method: "DELETE",
    }).catch(() => null);
    const ok = res?.ok === true;
    if (!ok) setBlocks(prev);
    return ok;
  }

  return { blocks, error, reload, unblock };
}

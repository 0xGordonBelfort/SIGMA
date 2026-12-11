"use client";

// useReferralLink — a user's referral address (their referral LINK) for the
// profile hover card. See /api/users/[username]/referral for what it is and
// who has one. Read lazily (only while `active`), cached per handle for the
// session, and de-duplicated, so a feed of hover cards costs one request per
// creator actually opened.
//
//   undefined → not read yet (or the read failed): the card shows no chip.
//   null      → this user has no referral link (not entitled): no chip.
//   string    → the link.

import { useEffect, useState } from "react";

const cache = new Map<string, string | null>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

async function load(key: string): Promise<void> {
  try {
    const res = await fetch(`/api/users/${encodeURIComponent(key)}/referral`, {
      cache: "no-store",
    });
    if (res.status === 404) {
      cache.set(key, null);
    } else if (res.ok) {
      const data = (await res.json()) as { referralUrl?: unknown };
      cache.set(key, typeof data.referralUrl === "string" ? data.referralUrl : null);
    }
    // Anything else (signed out, rate-limited, a server fault) stays unread,
    // so a later open can retry.
  } catch {
    /* transport failure — unread */
  }
  listeners.forEach((l) => l());
}

export function useReferralLink(
  handle: string | null | undefined,
  active: boolean
): string | null | undefined {
  const [, bump] = useState(0);
  const key = handle ? handle.trim().toLowerCase() : "";
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  useEffect(() => {
    if (!active || !key || cache.has(key) || inflight.has(key)) return;
    const p = load(key).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }, [active, key]);
  if (!key) return null;
  return cache.has(key) ? cache.get(key) : undefined;
}

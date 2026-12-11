"use client";

// terminalRowReads — the REAL reads behind a Terminal row's hover cards
// (D10, founder 2026-12-11: "wire everything now, no hiding").
//
// Three popovers on every board / dock row used to answer from nothing:
//   • the droplet's "Your liquidity" invented a $250 position on a tap;
//   • the safety pill printed the board route's placeholder zeros as a
//     measured top-10 concentration;
//   • "Join Community" flipped a local boolean to "Joined".
//
// Each now reads the app's existing backend, and LAZILY: nothing is fetched
// until a row's card is opened (hover / focus), because a board mounts ~30
// rows and the dock more. Reads are module-cached and de-duplicated, so every
// row shares one answer:
//   • the viewer's LP positions — ONE GET /api/portfolio/lp (the on-chain LP
//     reader the Liquidity view's My Positions uses) for all rows;
//   • top-10 concentration — GET /api/terminal/holders?mint= per mint (a
//     chain read; the route caches and rate-limits it);
//   • community membership — ONE GET /api/me/communities for all rows, and
//     POST / DELETE /api/communities/[mint]/join for the button, whose
//     answer (never a local flip) moves it.
// An unknown answer stays unknown: a failed or signed-out read is never
// rendered as "no position", "0%" or "not a member".

import { useCallback, useEffect, useState } from "react";

/* ── tiny shared-cache helper ──────────────────────────────────────── */

type Listener = () => void;

function makeStore<T>() {
  let value: T | undefined;
  let at = 0;
  let inflight: Promise<void> | null = null;
  const listeners = new Set<Listener>();
  return {
    get: () => value,
    fresh: (ttl: number) => value !== undefined && Date.now() - at < ttl,
    set(v: T) {
      value = v;
      at = Date.now();
      listeners.forEach((l) => l());
    },
    load(fn: () => Promise<T>): Promise<void> {
      if (inflight) return inflight;
      inflight = fn()
        .then((v) => this.set(v))
        .catch(() => {
          /* the loader encodes its own failure state */
        })
        .finally(() => {
          inflight = null;
        });
      return inflight;
    },
    subscribe(l: Listener) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

function useStoreValue<T>(store: ReturnType<typeof makeStore<T>>): T | undefined {
  const [, bump] = useState(0);
  useEffect(() => store.subscribe(() => bump((n) => n + 1)), [store]);
  return store.get();
}

/* ── 1. The viewer's LP position in one pool ───────────────────────── */

type LpSnapshot =
  | { kind: "ready"; byMint: Map<string, number | null> }
  | { kind: "signedOut" }
  | { kind: "failed" };

const LP_TTL_MS = 60_000;
const lpStore = makeStore<LpSnapshot>();

async function loadLp(): Promise<LpSnapshot> {
  try {
    const res = await fetch("/api/portfolio/lp", { cache: "no-store" });
    if (res.status === 401) return { kind: "signedOut" };
    if (!res.ok) return { kind: "failed" };
    const data = (await res.json()) as {
      lpPositions?: { poolId?: unknown; valueUsd?: unknown }[];
    };
    const byMint = new Map<string, number | null>();
    for (const p of data.lpPositions ?? []) {
      if (typeof p.poolId !== "string") continue;
      byMint.set(
        p.poolId,
        typeof p.valueUsd === "number" && Number.isFinite(p.valueUsd) ? p.valueUsd : null
      );
    }
    return { kind: "ready", byMint };
  } catch {
    return { kind: "failed" };
  }
}

/** The viewer's REAL position in `mint`'s Sigma DEX pool.
 *  `unknown`: not read yet, signed out, or the read failed — the card shows
 *  neither a position nor "you have none". `none`: the read answered and the
 *  viewer holds no LP in this pool. `position`: `valueUsd` is its dollar
 *  value (null when the SOL/USD oracle was down — the position is real, its
 *  value is not known). Reads only while `active`. */
export function useViewerLpPosition(
  mint: string | null,
  active: boolean
):
  | { status: "unknown" }
  | { status: "none" }
  | { status: "position"; valueUsd: number | null } {
  const snap = useStoreValue(lpStore);
  useEffect(() => {
    if (!active || !mint) return;
    if (lpStore.fresh(LP_TTL_MS)) return;
    void lpStore.load(loadLp);
  }, [active, mint]);
  if (!mint || !snap || snap.kind !== "ready") return { status: "unknown" };
  if (!snap.byMint.has(mint)) return { status: "none" };
  return { status: "position", valueUsd: snap.byMint.get(mint) ?? null };
}

/* ── 2. Top-10 holder concentration ────────────────────────────────── */

export type TopHolders = {
  top10Pct: number;
  breakdown: { label: string; pct: number }[];
};

const HOLDERS_TTL_MS = 60_000;
const holdersCache = new Map<string, { at: number; value: TopHolders | null }>();
const holdersInflight = new Map<string, Promise<void>>();
const holdersListeners = new Set<Listener>();

async function loadHolders(mint: string): Promise<void> {
  let value: TopHolders | null = null;
  let definitive = false;
  try {
    const res = await fetch(`/api/terminal/holders?mint=${encodeURIComponent(mint)}`, {
      cache: "no-store",
    });
    if (res.ok) {
      const data = (await res.json()) as {
        top10Pct?: unknown;
        breakdown?: unknown;
      };
      // The route answers { top10Pct: null } when it could not measure (an
      // RPC failure, nothing circulating yet) — that stays unmeasured.
      if (typeof data.top10Pct === "number" && Array.isArray(data.breakdown)) {
        value = {
          top10Pct: data.top10Pct,
          breakdown: (data.breakdown as { label?: unknown; pct?: unknown }[])
            .filter((b) => typeof b.label === "string" && typeof b.pct === "number")
            .map((b) => ({ label: b.label as string, pct: b.pct as number })),
        };
      }
      definitive = true;
    } else if (res.status === 400 || res.status === 404) {
      // Not a Solana mint (a Robinhood row) or not a launch: nothing to read.
      definitive = true;
    }
  } catch {
    /* transport failure — not cached, a later hover retries */
  }
  if (definitive) holdersCache.set(mint, { at: Date.now(), value });
  holdersListeners.forEach((l) => l());
}

/** Measured top-10 concentration for `mint`, or null while unread /
 *  unmeasurable. Reads only while `active`. */
export function useTopHolders(mint: string | null, active: boolean): TopHolders | null {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    holdersListeners.add(l);
    return () => {
      holdersListeners.delete(l);
    };
  }, []);
  useEffect(() => {
    if (!active || !mint) return;
    const hit = holdersCache.get(mint);
    if (hit && Date.now() - hit.at < HOLDERS_TTL_MS) return;
    if (holdersInflight.has(mint)) return;
    const p = loadHolders(mint).finally(() => holdersInflight.delete(mint));
    holdersInflight.set(mint, p);
  }, [active, mint]);
  return mint ? holdersCache.get(mint)?.value ?? null : null;
}

/* ── 3. Community membership + Join / Leave ────────────────────────── */

type MembershipSnapshot =
  | { kind: "ready"; mints: Set<string> }
  | { kind: "signedOut" }
  | { kind: "failed" };

const MEMBERSHIP_TTL_MS = 120_000;
const membershipStore = makeStore<MembershipSnapshot>();

async function loadMemberships(): Promise<MembershipSnapshot> {
  try {
    const res = await fetch("/api/me/communities", { cache: "no-store" });
    if (res.status === 401) return { kind: "signedOut" };
    if (!res.ok) return { kind: "failed" };
    const data = (await res.json()) as { options?: { mint?: unknown }[] };
    const mints = new Set<string>();
    for (const o of data.options ?? []) if (typeof o.mint === "string") mints.add(o.mint);
    return { kind: "ready", mints };
  } catch {
    return { kind: "failed" };
  }
}

function setMember(mint: string, member: boolean) {
  const snap = membershipStore.get();
  const mints = new Set(snap?.kind === "ready" ? snap.mints : []);
  if (member) mints.add(mint);
  else mints.delete(mint);
  membershipStore.set({ kind: "ready", mints });
}

/** The words for a join or leave the server refused. */
function refusal(status: number, code: unknown, ticker: string): string {
  if (status === 401) return "Sign in to join communities.";
  if (code === "BANNED") return "You've been banned from this community's chat.";
  if (code === "GATE_NOT_MET") return `Hold enough $${ticker} to join this community.`;
  if (status === 404) return "This community isn't available.";
  return "Couldn't update your membership. Try again.";
}

/** Whether the viewer is a member of `mint`'s community, and the button's
 *  action. `joined` is null until the server has answered (render the
 *  button as not-yet-known, never a guessed "Joined"). `toggle` posts the
 *  join or leave and moves the button only on the server's answer; a
 *  refusal comes back as the message to show. Reads only while `active`. */
export function useCommunityMembership(
  mint: string | null,
  ticker: string,
  active: boolean
): {
  joined: boolean | null;
  busy: boolean;
  toggle: () => Promise<{ ok: true } | { ok: false; message: string }>;
} {
  const snap = useStoreValue(membershipStore);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!active || !mint) return;
    if (membershipStore.fresh(MEMBERSHIP_TTL_MS)) return;
    void membershipStore.load(loadMemberships);
  }, [active, mint]);

  const joined =
    !mint || !snap
      ? null
      : snap.kind === "ready"
        ? snap.mints.has(mint)
        : snap.kind === "signedOut"
          ? false
          : null;

  const toggle = useCallback(async (): Promise<
    { ok: true } | { ok: false; message: string }
  > => {
    if (!mint) return { ok: false, message: "This community isn't available." };
    const leaving = joined === true;
    setBusy(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(mint)}/join`, {
        method: leaving ? "DELETE" : "POST",
      });
      if (!res.ok) {
        const code = ((await res.json().catch(() => null)) as { error?: unknown } | null)
          ?.error;
        return { ok: false, message: refusal(res.status, code, ticker) };
      }
      const data = (await res.json().catch(() => null)) as { joined?: unknown } | null;
      // The server's word moves the button; an answer without one re-reads.
      if (typeof data?.joined === "boolean") setMember(mint, data.joined);
      else void membershipStore.load(loadMemberships);
      return { ok: true };
    } catch {
      return { ok: false, message: "Couldn't reach Sigma. Check your connection and try again." };
    } finally {
      setBusy(false);
    }
  }, [mint, joined, ticker]);

  return { joined, busy, toggle };
}

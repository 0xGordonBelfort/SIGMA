"use client";

// One JSON read for a tab of the phone token page.
//
// The page mounts a tab as it is picked, so every read here starts when its
// tab is opened and never before (the vendor behind an outside token's trades
// and facts answers about thirty calls a minute for the whole app). What was
// read is kept for a few minutes: a tab that is picked again shows its last
// answer at once and reads again behind it.
//
// `failed` is a read that got no answer. The tab says so and offers another
// try; it never reads as "nobody" or "nothing". A failed re-read leaves what
// is on screen, and one with nothing on screen is asked for again by itself
// (RETRY_MS): a phone loses requests on a weak signal. An answer that says it
// is `partial` (the vendor refused a piece of it) is shown, and asked for again
// after a few seconds until whole, less often the longer the piece stays away.

import { useCallback, useEffect, useRef, useState } from "react";

export interface Read<T> {
  data: T | null;
  /** The first answer has not come yet. */
  loading: boolean;
  failed: boolean;
  /** The last answer's status: 401 is a visitor who is not signed in. */
  status: number | null;
  reload: () => void;
}

const KEEP_MS = 5 * 60_000;
const FRESH_MS = 8_000;
/** How long after the first, the second and every later answer with a piece
 *  missing. */
const PARTIAL_MS = [10_000, 10_000, 20_000, 40_000, 60_000];
/** How long after the first, the second and every later try that got nothing. */
const RETRY_MS = [4_000, 12_000, 30_000];
const MAX_KEPT = 40;
const kept = new Map<string, { at: number; data: unknown; status: number }>();

function keep(url: string, data: unknown, status: number) {
  kept.delete(url);
  kept.set(url, { at: Date.now(), data, status });
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value as string);
}

const isPartial = (body: unknown) => typeof body === "object" && body !== null && (body as { partial?: unknown }).partial === true;

interface State<T> {
  url: string | null;
  data: T | null;
  loading: boolean;
  failed: boolean;
  status: number | null;
}

function start<T>(url: string | null): State<T> {
  const hit = url ? kept.get(url) : undefined;
  const good = hit && Date.now() - hit.at < KEEP_MS ? hit : undefined;
  return { url, data: good ? (good.data as T) : null, loading: url !== null && !good, failed: false, status: good?.status ?? null };
}

/** What was read of `url` a moment ago, without asking for it. */
export const keptRead = <T,>(url: string): T | null => start<T>(url).data;

/** `value` as it stood when `read` last changed. The ledger's figures are
 *  ratios to the price as they were read, so they are kept beside the market
 *  cap and the price of that moment (phoneTokenMath.ratioNow). */
export function useAtRead(read: unknown, value: number | null): number | null {
  const [was, setWas] = useState({ read, value });
  if (was.read !== read || (was.value === null && value !== null)) {
    setWas({ read, value });
    return value;
  }
  return was.value;
}

/** Reads `url` (null: nothing to read), again every `every` ms while the page
 *  is in view when that is given. A 4xx other than 401 and 429 is an answer:
 *  its body is handed over with its status. */
export function useRead<T>(url: string | null, every = 0): Read<T> {
  const [state, setState] = useState<State<T>>(() => start<T>(url));
  const [turn, setTurn] = useState(0);
  // Another address: what was read for the last one is not shown under it.
  const shown = state.url === url ? state : start<T>(url);
  if (shown !== state) setState(shown);
  const forced = useRef(false);

  useEffect(() => {
    if (!url) return;
    const wasForced = forced.current;
    forced.current = false;
    const hit = kept.get(url);
    let live = true;
    let timer = 0;
    const abort = new AbortController();
    let short = isPartial(hit?.data) ? 1 : 0;
    let empty = start(url).data === null;
    let lost = 0;
    const again = () => {
      const wait = lost > 0 ? RETRY_MS[Math.min(lost, RETRY_MS.length) - 1] : short > 0 ? PARTIAL_MS[Math.min(short, PARTIAL_MS.length) - 1] : every;
      if (!live || wait <= 0) return;
      timer = window.setTimeout(() => {
        if (document.hidden) again();
        else void read();
      }, wait);
    };
    const read = async () => {
      try {
        const res = await fetch(url, { signal: abort.signal, headers: { accept: "application/json" } });
        const body = (await res.json().catch(() => null)) as T | null;
        if (!live) return;
        if (body === null || res.status >= 500 || res.status === 429) throw new Error(String(res.status));
        lost = 0;
        if (res.status === 401) {
          setState({ url, data: null, loading: false, failed: false, status: 401 });
        } else {
          short = isPartial(body) ? short + 1 : 0;
          empty = false;
          keep(url, body, res.status);
          setState({ url, data: body, loading: false, failed: false, status: res.status });
        }
      } catch {
        if (!live) return;
        if (empty) lost += 1;
        setState((s) => (s.url === url ? { ...s, loading: false, failed: s.data === null } : s));
      }
      again();
    };
    if (!wasForced && hit && Date.now() - hit.at < FRESH_MS) again();
    else void read();
    return () => {
      live = false;
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [url, every, turn]);

  const reload = useCallback(() => {
    forced.current = true;
    setState((s) => (s.data === null ? { ...s, loading: true, failed: false } : s));
    setTurn((n) => n + 1);
  }, []);
  return { data: shown.data, loading: shown.loading, failed: shown.failed, status: shown.status, reload };
}

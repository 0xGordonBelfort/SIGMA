"use client";

// useHandedOver — "has this coin's creator handed the whole creator leg to a
// fee sharing config?", for the surfaces a TRADER or HOLDER reads (the fee
// popover, the split badge, the Gold rewards block, the token page's fee tab).
//
// WHY THEY NEED IT. From the handover transaction on, the chain pays the whole
// creator leg to the locked sharing config: the team wallet is no longer paid
// and the holders share stops reflecting from new trades (what was already
// reflected stays claimable). The row's stored split still describes the
// launch as it was created, so a surface that prints it without asking this
// states a split that no longer pays.
//
// THE HOUR STILL COUNTS (founder, 2026-11-15, second round). A handed-over
// coin that has a Golden Hour — its Gold config's hour is 0–23, i.e. it was
// launched with a holders share — waives the WHOLE creator leg inside that
// hour: a buyer is not charged it, a seller gets it back, on the curve and on
// the DEX, and the sharing list receives nothing for those trades. Outside
// the hour, and on a handed-over coin with no hour, the whole leg goes to the
// list. So a fee quote needs two more facts than "handed over": the hour, and
// whether the clock is inside it. `useHandover` answers all three;
// `useHandedOver` is the boolean most surfaces need.
//
// ONE SOURCE: the Big Red read route's `view.state` — `handedOver` (the
// chain's BigRedState, decoded once on the server, cached there per mint) and
// `goldHourUtc` (the mint's Gold config, read by the same route for a
// handed-over mint only). No surface reads the stored flag value itself, so
// the sentinel can never be rendered.
//
// The copy a handed-over coin shows lives in src/lib/launchpad/badges.ts
// (HANDED_OVER_INFO and its labels), beside the badge sentences.
//
// THE HOUR IS FROZEN AT THE HANDOVER (founder, 2026-11-16, D4). Once the
// creator fees are handed over the Gold program refuses `set_gold_hour`
// (HourFrozenAtHandover), so a handed-over coin's hour never moves again —
// the same irreversible spirit as the share lock. Before the handover the
// creator may still move it, and it freezes at whatever it holds then.
//
// HONEST DEFAULT. Until the read answers — and when it cannot (a fixture, a
// Robinhood address, an unconfigured cluster, a failed RPC) — the hook says
// "not handed over" and the surface shows the split as created. A handover is
// permanent, so a true is never taken back, and its hour is frozen with it.
// Every answer is still re-asked after a short while: that is how a coin that
// was NOT handed over a minute ago is noticed once it is, and it costs nothing
// to keep for a handed-over one (a Gold program from before 2026-11-16 does
// not enforce the freeze, and the surface should show what the chain holds).

import { useEffect, useState } from "react";
import { isGoldHour } from "@/lib/gold/encode";

/** How long an answer is reused before it is asked again. */
const ANSWER_TTL_MS = 60_000;
/** How often an open surface re-checks the clock against the hour. The hour
 *  starts and ends on a wall-clock boundary; a quote may lag it by this. */
const CLOCK_TICK_MS = 15_000;

/** Solana mint: base58, 32-44 chars. Handover exists on the Solana venues
 *  only, so nothing else is ever asked about. */
const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

interface Answer {
  handedOver: boolean;
  /** The coin's Golden Hour, UTC 0–23; null when it has none (or is not
   *  handed over — the route sends the hour for handed-over mints only). */
  hourUtc: number | null;
}

const NOT_HANDED_OVER: Answer = { handedOver: false, hourUtc: null };

const answers = new Map<string, { at: number } & Answer>();
const inflight = new Map<string, Promise<Answer>>();

/** The remembered answer and whether it is still fresh. A stale "handed
 *  over" is still returned (the handover is permanent and its hour is frozen
 *  with it); a stale "not handed over" is not an answer. */
function cached(mint: string): { answer: Answer | undefined; fresh: boolean } {
  const hit = answers.get(mint);
  if (!hit) return { answer: undefined, fresh: false };
  const fresh = Date.now() - hit.at < ANSWER_TTL_MS;
  return { answer: hit.handedOver || fresh ? hit : undefined, fresh };
}

function ask(mint: string): Promise<Answer> {
  let pending = inflight.get(mint);
  if (!pending) {
    pending = fetch(`/api/launchpad/${mint}/bigred`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { view?: { state?: { handedOver?: unknown; goldHourUtc?: unknown } } } | null) => {
        const state = payload?.view?.state;
        // An unavailable view (no state) is not an answer: keep whatever is
        // remembered and ask again next time.
        if (!state) return answers.get(mint) ?? NOT_HANDED_OVER;
        const handedOver = state.handedOver === true;
        const h = state.goldHourUtc;
        const hourUtc = handedOver && typeof h === "number" && Number.isInteger(h) && h >= 0 && h <= 23 ? h : null;
        const answer: Answer = { handedOver, hourUtc };
        answers.set(mint, { at: Date.now(), ...answer });
        return answer;
      })
      .catch(() => answers.get(mint) ?? NOT_HANDED_OVER)
      .finally(() => inflight.delete(mint));
    inflight.set(mint, pending);
  }
  return pending;
}

export interface Handover {
  /** The chain says this mint's creator leg is handed to a fee sharing list. */
  handedOver: boolean;
  /** Its Golden Hour, UTC 0–23, or null when it has none. Always null when
   *  not handed over. */
  hourUtc: number | null;
  /** Handed over, has an hour, and the clock is inside it right now: the
   *  chain is waiving the whole creator leg. This is the `goldHour` a fee
   *  quote passes with `handedOver` (fees.ts computeTradeFeesForTier). */
  inHour: boolean;
}

/**
 * What the chain says about this mint's handover, its hour, and whether that
 * hour is running. Pass null (or a non-Solana identity) to ask nothing — a
 * board row passes its mint only while its popover is open, so a board of
 * rows costs no reads and runs no timers.
 */
export function useHandover(mint: string | null | undefined): Handover {
  const key = mint && BASE58_MINT.test(mint) ? mint : null;
  const [answer, setAnswer] = useState<({ mint: string } & Answer) | null>(null);
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const refresh = () => {
      if (cached(key).fresh) return;
      void ask(key).then((a) => {
        if (!cancelled) setAnswer({ mint: key, ...a });
      });
    };
    refresh();
    const timer = setInterval(refresh, ANSWER_TTL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [key]);

  const known: Answer = (key ? (cached(key).answer ?? (answer?.mint === key ? answer : undefined)) : undefined) ?? NOT_HANDED_OVER;
  const hourUtc = known.handedOver ? known.hourUtc : null;

  // The clock is watched only for a coin that has an hour to be inside.
  useEffect(() => {
    if (hourUtc === null) return;
    const tick = () => setNowSecs(Math.floor(Date.now() / 1000));
    // At once (the mount-time reading may be minutes old by the time a
    // popover opens), then on the tick.
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, CLOCK_TICK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [hourUtc]);

  return {
    handedOver: known.handedOver,
    hourUtc,
    inHour: hourUtc !== null && isGoldHour(nowSecs, hourUtc),
  };
}

/**
 * True once the chain says this mint's creator leg is handed over. The
 * boolean view of `useHandover`, for a surface that prints no fee figure.
 */
export function useHandedOver(mint: string | null | undefined): boolean {
  return useHandover(mint).handedOver;
}

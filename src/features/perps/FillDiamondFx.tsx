"use client";
// THE DIAMOND ANIMATION ON A PERPS FILL (founder, 2026-12-07: "Every fill
// earns diamonds … with the explosion animation trickling into the rank
// box").
//
// It is the app's ONE diamond animation, the rewards bus every heart and
// every buy already fires (components/rewards/DiamondRewards.tsx
// `rewardFromHeart`, glyph "none": a trade, not a like). Nothing is drawn
// here: this file only says when, from where, to whom and with what figure.
//   • WHEN: on a fill the venue reports for the account (useFillEvents), never
//     on a button press or a send's reply. AND NOT UNDERNEATH CREATE THESIS:
//     a fill that opened a position opens that popup at once (PerpsTicket),
//     a moment before the fill is heard of here, and the burst's layer sits
//     under every modal. So the animation waits for the popup to be closed
//     and plays then (ThesisComposeContext `whenClosed`).
//   • FROM: the order button, the point of action. With the ticket scrolled
//     out of view, the pair of senders, then the middle of the page.
//   • TO THE TRADER: the bus's own counter, which on this page is the rank
//     bar under Create (AccountSwitcherFooter registers it).
//   • TO THE CREATOR: nobody. A perps market is the venue's; none has a
//     Sigma-side creator, so there is no avatar to fly to and no leg is
//     drawn. The DEX rocket's rule ("the animation always runs, the creator
//     side only with a Sigma creator"), which the bus keeps by skipping a
//     null `creatorRect`. Whose the second diamond is, is the founder's.
//
// THE FIGURE IS THE SERVER'S, OR THERE IS NONE (founder, 2026-12-07:
// "Internal testers keep every diamond they earned on testnet"). The page
// asks the server to look (POST /api/perps/fills/credit, which is sent
// nothing: the server reads the venue for the account itself, and credits
// only an account on the tester list). What it answers is the whole diamonds
// the credit ADDED to the ledger and the ledger's balance after it:
//   • added above zero → the animation carries both as `kept`: "+N" pops at
//     the rank bar when the diamond lands, and the bar's total takes the
//     balance (DiamondRewards.tsx, KEPT DIAMONDS: exactly what the server's
//     own total does not hold yet, at that total's multiplier, so nothing is
//     ever counted twice). ONE diamond flies whatever N is: the figure never
//     goes in as `amount`, which is how many fly.
//   • zero, or no answer in time, or a refusal (not a tester, a build that
//     does not write to the ledger, the venue not answering) → the
//     animation runs `uncredited`: the explosion and the flight, no "+N". A
//     fill that earned under a whole diamond is recorded all the same; its
//     fraction shows with the fill that completes it.
//
// WHEN THE SERVER IS ASKED. A fill is credited by the server looking, and
// nothing but this page asks it to:
//   • ONCE WHEN THE ACCOUNT'S FILLS ARE FIRST IN HAND (the page opening, a
//     switch of account; later than that while the list cannot be read):
//     what filled before then (an order left resting, a trade made
//     elsewhere, a trade made on this page before its first list could be
//     read) is credited then, without an animation, and the bar takes the
//     balance. A browser that cannot reach the venue never has the fills
//     (its balance, positions and open orders come through this app's
//     server; the fills have no way round: hl/accountFallback.ts), and so
//     never asks.
//   • ON EACH READ THAT BRINGS A FILL. Fills heard of together share one
//     ask, and so do fills heard of while one is in flight: one ask at a
//     time. The figure an ask answers with pops on ONE of the fills that
//     shared it.
//   • AGAIN, a bounded number of times, when the answer says to: the server
//     or the venue did not answer (or not in time), the server said "too
//     many requests" (waited out, ten seconds at the most), the venue listed
//     more than one request reads, or (after a fill) the look wrote nothing:
//     the venue's list may not have shown the fill yet.
//   • LATER, up to three more asks, when an ask ended without getting
//     through (no answer with its tries used up, or "no perps wallet on
//     record yet"): half a minute after it ended, a minute after the next
//     ended and two minutes after the one after that; two seconds after each
//     when the server only had more to read.
// WHAT THE PAGE HEARS OF, AND WHEN, is the account reader's
// (useTesterPerps.ts, accountReads.ts): the fills are read when the account's
// mark moves and when this tab sends anything, once more about ten seconds
// after either, and otherwise once a minute (the times are accountReads.ts's
// ACCOUNT_READ_TIMES). A signed-in tester's are always this browser's own
// read of the venue (in a development build with nobody signed in, the
// shared wallet's are the dev server's: useTestnet.ts).
// NO PASS STARTS while the tab is not in view (one already under way runs to
// its end), but for the one pass every start of the reads makes whatever the
// tab's visibility (the page opening; a send of this tab's answered after
// the tab was hidden). And the fills are not asked for while the reads stand
// down because the venue refused this network address one for rate, five
// seconds to a minute at a time (hl/readBudget.ts): no pass starts then
// (visiblePoll.ts); or, while the test network's reads are asking this app's
// server first (hl/client.ts asksSigmaFirst: for a minute after the venue
// failed one and the server answered it), the passes go on, ten seconds
// apart, without the fills, but for a start's first read (useTesterPerps.ts,
// hl/accountFallback.ts). So a fill made while the tab is hidden is heard
// of, drawn and credited when the page reads again; one made while the venue
// is failing or refusing this browser, when a read of the fills next gets
// through: up to about a minute after the venue answers again when it was
// failing; when it was refusing for rate, up to about a minute after the
// stand-down is over, which is itself up to a minute (a turn at the fills
// that falls in a stand-down is not sent and still counts as a failed one,
// so the wait before the next goes on doubling: accountReads.ts).
// A moved mark gets the fills a SECOND look. The fills are read together
// with the agents and the builder approval, and the three count as read
// together. When the read at the move got all three, another follows about
// ten seconds later, for a fill the venue's list did not show yet (it can
// trail the balance by a moment). When any of the three could not be read,
// all are asked for again on the first pass five seconds or more later (the
// next pass: five seconds on, ten while the reads ask this app's server
// first), then twice as long each time that fails again, up to a minute; the
// read that gets them is followed a minute later, not ten seconds. A fill
// the list shows at none of those looks is heard of at the next minute's
// read.
//
// An answer of "not on the list" is believed for a minute: the account's
// fills are drawn and nothing is asked. When the minute is up the next fill
// asks again; and if a fill was drawn unasked during the minute, one ask is
// made by itself at its end (an account can be put on the list while its
// page is open).
//
// This file must never send an order, never say what filled to the server,
// and never show a figure the server did not give it.
import { useCallback, useEffect, useRef } from "react";
import { useDiamondRewards, useKeptDiamonds, type KeptCredit } from "@/components/rewards/DiamondRewards";
import { useThesisCompose } from "@/components/thesis/ThesisComposeContext";
import { devMockFillCredited, isDevMockFill } from "./devMockFill";
import { useFillEvents } from "./useFillEvents";
import type { TestnetAccount } from "./useTestnet";

/** The places the explosion may start from, first one on screen wins. */
const ORIGINS = ["[data-order-button]", "[data-senders]", "[data-perps-pane]"] as const;

function originRect(): DOMRect | null {
  for (const selector of ORIGINS) {
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      const r = el.getBoundingClientRect();
      const onScreen =
        r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
      if (onScreen) return r;
    }
  }
  return null;
}

/** How long the animation waits for the server's figure before running
 *  without one. The credit itself is not cancelled: what it writes reaches
 *  the bar's total when the answer comes. */
const CREDIT_WAIT_MS = 5_000;
/** Requests one ask may make: the first and three more. */
const MAX_REQUESTS = 4;
/** How long one request may take before it is given up as unanswered. A
 *  first credit can read several pages of the venue and write thousands of
 *  rows; what it has written by then is kept, and the next request goes on
 *  from there. */
const REQUEST_TIMEOUT_MS = 20_000;
/** The wait before asking again after no answer. */
const RETRY_MS = 2_000;
/** The longest a "too many requests" answer is waited out. */
const RATE_WAIT_MAX_MS = 10_000;
/** After a fill, the wait before the one second look when the first wrote
 *  nothing: the venue's list can trail the page's own read by a moment. */
const FILL_LAG_MS = 2_000;
/** How long "not on the list" is believed before the server is asked again. */
const INELIGIBLE_MS = 60_000;
/** When an ask that did not get through is made again, by how many it has
 *  been already; and the short wait when the server only had more to read. */
const FOLLOW_UP_MS = [30_000, 60_000, 120_000] as const;
const MORE_FOLLOW_UP_MS = 2_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** One request's answer, as far as the page acts on it. */
type Answer =
  | { kind: "credited"; fills: number; added: number; balance: number | null; more: boolean }
  /** Not on the tester list. */
  | { kind: "ineligible" }
  /** On the list, with no perps wallet on the server's record yet. */
  | { kind: "no-wallet" }
  /** Nothing to wait for: signed out, the route or the ledger not there, or
   *  an answer about another account than this page's. */
  | { kind: "off" }
  /** No answer worth the name; worth asking again after `afterMs`. */
  | { kind: "again"; afterMs: number };

/** One request. `account` is the perps account this page shows. */
async function request(account: string | null): Promise<Answer> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch("/api/perps/fills/credit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      cache: "no-store",
      credentials: "same-origin",
      signal: stop.signal,
    });
    if (res.status === 429) {
      const seconds = Number(res.headers.get("retry-after"));
      const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : RETRY_MS;
      return { kind: "again", afterMs: Math.min(wait, RATE_WAIT_MAX_MS) };
    }
    const body = (await res.json().catch(() => null)) as {
      ok?: unknown;
      error?: unknown;
      eligible?: unknown;
      reason?: unknown;
      account?: unknown;
      fills?: unknown;
      added?: unknown;
      balance?: unknown;
      more?: unknown;
    } | null;
    if (!res.ok) {
      // A ledger that is not there is not worth another ask now; nor is
      // anything the server refused outright. Every other server-side
      // failure is: a failed run, the venue or the session lookup not
      // answering, a long run the platform cut short (what it wrote is kept).
      const notThere = res.status === 503 && body?.error === "LEDGER_UNAVAILABLE";
      return res.status >= 500 && !notThere ? { kind: "again", afterMs: RETRY_MS } : { kind: "off" };
    }
    // An answer that said yes and whose body did not arrive whole (the
    // connection dropped, the request ran out of time mid-body) is no answer.
    if (body === null) return { kind: "again", afterMs: RETRY_MS };
    if (body.ok !== true) return { kind: "off" };
    if (body.eligible !== true) return body.reason === "no-wallet" ? { kind: "no-wallet" } : { kind: "ineligible" };
    // The server answers for the signed-in user's own account. When that is
    // not the account on this page (the session changed in another tab; a
    // development server's shared wallet), the answer is not this page's.
    if (account !== null && typeof body.account === "string" && body.account.toLowerCase() !== account.toLowerCase()) return { kind: "off" };
    return {
      kind: "credited",
      fills: whole(body.fills) ? body.fills : 0,
      added: whole(body.added) ? body.added : 0,
      balance: whole(body.balance) ? body.balance : null,
      more: body.more === true,
    };
  } catch {
    // The network failed, or the request ran out of time.
    return { kind: "again", afterMs: RETRY_MS };
  } finally {
    clearTimeout(timer);
  }
}

/** What one ask came to, over all its requests. Shared by every fill that
 *  rode it; `claimed` is set by the one that pops its figure. */
interface Credit {
  status: "credited" | "ineligible" | "no-wallet" | "off" | "failed";
  /** Whole diamonds the ask added to the ledger. */
  added: number;
  /** The ledger's balance after it, when the server said. */
  balance: number | null;
  /** The server still had more to read when the ask ran out of requests. */
  more: boolean;
  claimed: boolean;
}

/** One ask: a request, and the bounded follow-ups its answers call for.
 *  Never throws. */
async function ask(afterFill: boolean, account: string | null): Promise<Credit> {
  const credit: Credit = { status: "failed", added: 0, balance: null, more: false, claimed: false };
  let fills = 0;
  let lookedAgain = false;
  for (let n = 0; n < MAX_REQUESTS; n++) {
    const answer = await request(account);
    if (answer.kind === "again") {
      if (n < MAX_REQUESTS - 1) await sleep(answer.afterMs);
      continue;
    }
    if (answer.kind !== "credited") {
      // What earlier requests of this ask credited stands.
      if (credit.status !== "credited") credit.status = answer.kind;
      return credit;
    }
    credit.status = "credited";
    credit.added += answer.added;
    if (answer.balance !== null) credit.balance = answer.balance;
    credit.more = answer.more;
    fills += answer.fills;
    // The venue listed more than one request reads: go on.
    if (answer.more) continue;
    // After a fill, a look that wrote nothing gets one second look.
    if (afterFill && fills === 0 && !lookedAgain && n < MAX_REQUESTS - 1) {
      lookedAgain = true;
      await sleep(FILL_LAG_MS);
      continue;
    }
    return credit;
  }
  return credit;
}

/** One ask at a time. Callers in the same moment share an ask; callers
 *  while one is in flight share the next, which starts when that one ends. */
function createAsker(): (afterFill: boolean, account: string | null) => Promise<Credit> {
  let waiting: { afterFill: boolean; account: string | null; promise: Promise<Credit>; resolve: (credit: Credit) => void } | null = null;
  let running = false;
  const pump = () => {
    if (running || !waiting) return;
    const turn = waiting;
    waiting = null;
    running = true;
    void ask(turn.afterFill, turn.account)
      .then(turn.resolve, () => turn.resolve({ status: "failed", added: 0, balance: null, more: false, claimed: false }))
      .finally(() => {
        running = false;
        pump();
      });
  };
  return (afterFill, account) => {
    if (waiting) {
      waiting.afterFill = waiting.afterFill || afterFill;
      waiting.account = account;
      return waiting.promise;
    }
    let resolve!: (credit: Credit) => void;
    const promise = new Promise<Credit>((r) => {
      resolve = r;
    });
    waiting = { afterFill, account, promise, resolve };
    // Started after this moment's other callers have joined.
    queueMicrotask(pump);
    return promise;
  };
}

/** Asks the server to credit the account's fills (once when it first has
 *  them, and on each fill) and fires the animation once per fill of
 *  `account`. Draws nothing itself. */
export function FillDiamondFx({ account }: { account: TestnetAccount | null }) {
  const rewards = useDiamondRewards();
  const balanceSeen = useKeptDiamonds()?.balanceSeen;
  const whenThesisClosed = useThesisCompose()?.whenClosed;
  const asker = useRef<ReturnType<typeof createAsker> | null>(null);
  const askServer = useCallback((afterFill: boolean, forUser: string | null) => {
    if (!asker.current) asker.current = createAsker();
    return asker.current(afterFill, forUser);
  }, []);
  /** The account the server has said is not on the list, and until when
   *  that is believed. */
  const ineligible = useRef<{ user: string; until: number } | null>(null);
  /** The asks owed after one that did not get through. */
  const owed = useRef<{ tries: number; timer: ReturnType<typeof setTimeout> | null }>({ tries: 0, timer: null });
  /** The one ask owed at the end of a believed "not on the list", when a
   *  fill was drawn unasked meanwhile. */
  const recheck = useRef<ReturnType<typeof setTimeout> | null>(null);
  const user = account?.user ?? null;
  const userNow = useRef(user);
  const mounted = useRef(true);
  useEffect(() => {
    userNow.current = user;
  }, [user]);
  useEffect(() => {
    mounted.current = true;
    const pending = owed.current;
    return () => {
      mounted.current = false;
      if (pending.timer !== null) clearTimeout(pending.timer);
      pending.timer = null;
      if (recheck.current !== null) clearTimeout(recheck.current);
      recheck.current = null;
    };
  }, []);

  /** Draws the animation, with the kept figure or without one, once Create
   *  Thesis is not covering the page. When nothing can be drawn then (no bus
   *  on this surface, nothing on screen to start from) the bar's total still
   *  takes a kept balance. */
  const draw = useCallback(
    (kept: KeptCredit | null) => {
      const now = () => {
        // Measured now, not when the fill was heard of: the page may have moved.
        const heartRect = rewards ? originRect() : null;
        if (!rewards || !heartRect) {
          if (kept) balanceSeen?.(kept.balance);
          return;
        }
        rewards.rewardFromHeart({
          heartRect,
          diamondRect: null,
          creatorRect: null,
          amount: 1,
          glyph: "none",
          ...(kept ? { kept } : { uncredited: true }),
        });
      };
      if (whenThesisClosed) whenThesisClosed(now);
      else now();
    },
    [rewards, balanceSeen, whenThesisClosed]
  );

  /** What every ask's outcome means for the asks to come: how long "not on
   *  the list" is believed, and an ask that did not get through is made
   *  again later. Shows nothing. */
  const settle = useCallback(
    function settle(credit: Credit, forUser: string | null) {
      if (credit.status === "ineligible" && forUser !== null) ineligible.current = { user: forUser, until: Date.now() + INELIGIBLE_MS };
      const unfinished = credit.status === "failed" || credit.status === "no-wallet" || (credit.status === "credited" && credit.more);
      const later = owed.current;
      if (!unfinished) {
        later.tries = 0;
        return;
      }
      if (later.timer !== null || later.tries >= FOLLOW_UP_MS.length) return;
      const wait = credit.status === "credited" ? MORE_FOLLOW_UP_MS : FOLLOW_UP_MS[later.tries];
      later.tries += 1;
      later.timer = setTimeout(() => {
        later.timer = null;
        if (!mounted.current || userNow.current !== forUser) return;
        void askServer(false, forUser).then((again) => {
          // No animation for a credit found late: the bar takes the balance.
          if (again.balance !== null) balanceSeen?.(again.balance);
          settle(again, forUser);
        });
      }, wait);
    },
    [askServer, balanceSeen]
  );

  const onBaseline = useCallback(
    (forUser: string) => {
      // The dev-only recorded fills are on no venue: the server is not asked.
      if (isDevMockFill()) return;
      // Another account's owed asks are not this one's.
      if (owed.current.timer !== null) clearTimeout(owed.current.timer);
      owed.current.timer = null;
      owed.current.tries = 0;
      if (recheck.current !== null) clearTimeout(recheck.current);
      recheck.current = null;
      void askServer(false, forUser).then((credit) => {
        // No animation for what filled before the fills were first in hand:
        // the bar just takes the balance.
        if (credit.balance !== null) balanceSeen?.(credit.balance);
        settle(credit, forUser);
      });
    },
    [askServer, balanceSeen, settle]
  );

  const onFill = useCallback(() => {
    if (isDevMockFill()) {
      // On no venue, so the server is not asked; the door's own switch says
      // whether to draw it as a credited one: an ordinary session "+1", as
      // a heart's is. Nothing is recorded.
      const heartRect = originRect();
      if (!rewards || !heartRect) return;
      rewards.rewardFromHeart({
        heartRect,
        diamondRect: null,
        creatorRect: null,
        amount: 1,
        glyph: "none",
        ...(devMockFillCredited() ? {} : { uncredited: true }),
      });
      return;
    }
    const forUser = userNow.current;
    const held = ineligible.current;
    if (forUser !== null && held !== null && held.user === forUser && Date.now() < held.until) {
      draw(null);
      // Drawn without asking. The account may have been put on the list
      // since: ask once, by itself, when the minute is up.
      if (recheck.current === null) {
        recheck.current = setTimeout(() => {
          recheck.current = null;
          if (!mounted.current || userNow.current !== forUser) return;
          void askServer(false, forUser).then((credit) => {
            // No animation for a credit found late: the bar takes the balance.
            if (credit.balance !== null) balanceSeen?.(credit.balance);
            settle(credit, forUser);
          });
        }, Math.max(0, held.until - Date.now()) + 250);
      }
      return;
    }
    const asked = askServer(true, forUser);
    let waitedOut = false;
    const wait = setTimeout(() => {
      waitedOut = true;
      draw(null);
    }, CREDIT_WAIT_MS);
    void asked.then((credit) => {
      settle(credit, forUser);
      if (waitedOut) {
        // The animation has run without a figure. The total still takes
        // the balance.
        if (credit.balance !== null) balanceSeen?.(credit.balance);
        return;
      }
      clearTimeout(wait);
      if (credit.balance !== null && credit.added > 0 && !credit.claimed) {
        // This fill pops the figure; the bar takes the balance as its
        // diamond lands (or at once, when nothing can be drawn).
        credit.claimed = true;
        draw({ added: credit.added, balance: credit.balance });
        return;
      }
      draw(null);
      // Nothing added (the balance is still worth having: it may have grown
      // by another page's ask). A figure another fill is popping reaches the
      // bar with that fill's diamond.
      if (credit.balance !== null && credit.added === 0) balanceSeen?.(credit.balance);
    });
  }, [rewards, draw, askServer, balanceSeen, settle]);

  useFillEvents(account, onFill, onBaseline);
  return null;
}

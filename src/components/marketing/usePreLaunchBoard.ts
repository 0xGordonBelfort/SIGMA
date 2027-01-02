"use client";

// The Pre-Launch board as it is read, by the phone's leaderboard and by the desktop's tab:
// which coin is looked at, the search, the rows, and the way to X and back. With the viewer's
// Demo switch on the answer is lib/grind/demoBoard's and the route is not asked.

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { practiceOn } from "@/components/token/phone/practice";
import { useRead } from "@/components/token/phone/useRead";
import type { BoardReader, demoPreLaunchBoard } from "@/lib/grind/demoBoard";
import { PRE_LAUNCH_BOARD, type PickCoin } from "@/lib/marketing/boardRows";
import { normalizeHashtag } from "@/lib/marketing/hashtag";
import type { XLeaderboardAnswer } from "@/lib/marketing/leaderboard";
import { noticeFor } from "./xConnectNotice";

/** As many as a board shows; the reader's own place is known past that. */
export const MOST_ROWS = 50;
/** A search is asked for once the typing rests. */
const REST_MS = 200;

/** A coin as the boards name it: one of the picker, or one whose count is over. */
export type BoardCoin = Pick<PickCoin, "ticker" | "hashtag" | "name" | "imageUrl" | "allocationBps" | "art">;

export function usePreLaunchBoard(me: BoardReader | null) {
  const demo = useDemoMode();
  const params = useSearchParams();
  // What the address asked for: a coin (`?coin=`, and with nothing after it all of them), and
  // what X said to somebody who comes back from there. That is taken once, and off the address.
  const [came] = useState(() => {
    const coin = params.get("coin");
    return { coin: coin === null ? undefined : coin === "" ? null : (normalizeHashtag(coin) ?? undefined), x: params.get("x"), reason: params.get("x_reason") };
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("x")) return;
    url.searchParams.delete("x");
    url.searchParams.delete("x_reason");
    window.history.replaceState(null, "", url);
  }, []);

  /** Undefined: the first coin there is. Null: all of them. */
  const [asked, setAsked] = useState<string | null | undefined>(came.coin);
  /** The address keeps it: for the next visit to this board, and for the way back from X. */
  const pick = (hashtag: string | null) => {
    setAsked(hashtag);
    const url = new URL(window.location.href);
    url.searchParams.set("coin", hashtag ?? "");
    window.history.replaceState(null, "", url);
  };
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(typed.trim()), REST_MS);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const url = useMemo(() => {
    const ask = new URLSearchParams({ open: "1", limit: String(MOST_ROWS) });
    if (asked === undefined) ask.set("first", "1");
    else if (asked !== null) ask.set("hashtag", asked);
    if (q) ask.set("q", q);
    return `/api/marketing/leaderboard?${ask}`;
  }, [asked, q]);
  const read = useRead<XLeaderboardAnswer>(demo ? null : url);

  const [samples, setSamples] = useState<{ make: typeof demoPreLaunchBoard; at: number } | null>(null);
  useEffect(() => {
    if (!demo) return;
    let live = true;
    void import("@/lib/grind/demoBoard").then((m) => live && setSamples({ make: m.demoPreLaunchBoard, at: Date.now() }));
    return () => void (live = false);
  }, [demo]);
  const made = useMemo(() => samples?.make(demo, { me, hashtag: asked, q, limit: MOST_ROWS, now: samples.at }) ?? null, [samples, demo, me, asked, q]);

  const answer = demo ? made : read.status === 200 ? read.data : null;
  const failed = !demo && !answer && (read.failed || read.status !== null);
  // The coins, and the reader's own X, are the same on every answer: they stay while another
  // coin is read.
  const [last, setLast] = useState<XLeaderboardAnswer | null>(null);
  if (answer && answer !== last) setLast(answer);
  // A coin nobody knows (an old link): the first one.
  if (answer && typeof asked === "string" && !answer.campaign) setAsked(undefined);

  const tag = asked === undefined ? (last?.campaign?.hashtag ?? null) : asked;
  const coins: readonly PickCoin[] = last?.open ?? [];
  const coin: BoardCoin | null = tag === null ? null : (coins.find((c) => c.hashtag === tag) ?? (last?.campaign?.hashtag === tag ? { ...last.campaign, name: last.campaign.name ?? last.campaign.ticker, hashtag: tag } : null));
  // While a search is on its way the rows of the one before it stand. Another coin's don't.
  const same = last !== null && (last.campaign?.hashtag ?? null) === tag;
  const board = answer ?? (same && !failed ? last : null);

  /* ── the way to X ── */
  const [connecting, setConnecting] = useState(false);
  const [pretended, setPretended] = useState(false);
  const [said, setSaid] = useState<string | null>(() => (came.x && came.x !== "connected" ? (noticeFor(came.x, null, came.reason)?.text ?? null) : null));
  const x = pretended && me ? { connected: true, handle: me.username, configured: true } : last?.x;
  // Back from X's own page with the browser's arrow: nothing is on its way any more.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setConnecting(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  const connect = () => {
    if (connecting) return;
    setSaid(null);
    if (practiceOn()) {
      setConnecting(true);
      window.setTimeout(() => {
        setConnecting(false);
        setPretended(true);
      }, 900);
      return;
    }
    if (!x?.configured) return setSaid("Can\u2019t connect X right now.");
    setConnecting(true);
    const back = new URLSearchParams({ board: PRE_LAUNCH_BOARD, ...(asked === undefined ? {} : { coin: asked ?? "" }) });
    window.location.assign(`/api/x/connect?next=${encodeURIComponent(`/leaderboard?${back}`)}`);
  };

  return {
    demo,
    /** Whether anything is known yet of the coins and the reader. */
    known: last !== null,
    coins,
    /** The one in view. Null: all of them. */
    coin,
    pick,
    typed,
    find: setTyped,
    /** Null while it is read. */
    board,
    failed,
    again: read.reload,
    signedIn: !!last?.viewer,
    x,
    connect,
    connecting,
    /** Why X is not connected, in words. */
    said,
  };
}

export type PreLaunchRead = ReturnType<typeof usePreLaunchBoard>;

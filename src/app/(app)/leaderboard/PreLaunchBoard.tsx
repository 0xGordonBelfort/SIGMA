"use client";

// Pre-Launch, the second tab of the desktop's leaderboard: who posts the most on X about a
// coin before its launch, and the share of its pool that comes to. It is the phone's board
// (components/leaderboard/phone/PreLaunch) in the frame of the Diamonds board beside it, and
// both read the same answer through the same hook.

import Link from "next/link";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { XConnectModal } from "@/components/marketing/XConnectModal";
import { XLogo } from "@/components/marketing/XLogo";
import { MOST_ROWS, usePreLaunchBoard, type BoardCoin, type PreLaunchRead } from "@/components/marketing/usePreLaunchBoard";
import { Avatar } from "@/components/ui/Avatar";
import { demoExtrasFor } from "@/lib/communities/demo";
import type { BoardReader } from "@/lib/grind/demoBoard";
import { drewWords, pointsWords, shareWords, shortly, updatedWords } from "@/lib/marketing/boardRows";
import type { XLeaderboardRow } from "@/lib/marketing/leaderboard";
import { cn } from "@/lib/utils";
import { PreLaunchFrame, WaitingRows } from "./PreLaunchFrame";
import { CARD, PlaceNumber, SectionStrip, YouChip } from "./boardParts";

const FIELD = "h-9 rounded-lg border border-ink-700 bg-ink-900 text-[12.5px] font-semibold text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none";

function Art({ of }: { of: BoardCoin }) {
  const art = of.art ?? demoExtrasFor(of.ticker);
  return (
    <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-lg">
      <CommunityArt ticker={of.ticker} motif={art.motif} hue={art.hue} imageUrl={of.imageUrl} tag="tile" />
    </span>
  );
}

/** Which coin, and the search. */
function Controls({ read }: { read: PreLaunchRead }) {
  const { coin, coins } = read;
  // A coin whose count is over is no longer among the open ones: it is there while it is looked at.
  const choices = coin && !coins.some((c) => c.hashtag === coin.hashtag) ? [coin, ...coins] : coins;
  return (
    <div className="flex items-center gap-2.5 border-b border-white/10 px-5 py-3">
      {coin ? <Art of={coin} /> : null}
      <select value={coin?.hashtag ?? ""} onChange={(e) => read.pick(e.target.value || null)} aria-label="Coin" className={cn(FIELD, "min-w-0 max-w-[46%] cursor-pointer px-2")}>
        {choices.map((c) => (
          <option key={c.hashtag} value={c.hashtag ?? ""}>
            {c.name} &middot; #{c.hashtag}
          </option>
        ))}
        <option value="">All campaigns</option>
      </select>
      <label className="relative min-w-0 flex-1">
        <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-500" aria-hidden />
        <input type="search" value={read.typed} onChange={(e) => read.find(e.target.value)} placeholder="Search by name" aria-label="Search the board" className={cn(FIELD, "w-full pl-8 pr-2")} />
      </label>
    </div>
  );
}

/** What the coin pays out, and when the posts were last counted. */
function Facts({ read }: { read: PreLaunchRead }) {
  const { board, coin } = read;
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const campaign = coin ? board?.campaign : undefined;
  const title = campaign
    ? [
        `${shortly(campaign.poolTokens)} ${campaign.ticker} pool`,
        `${campaign.allocationBps / 100}% of supply`,
        ...(board?.threshold ? [`${shortly(board.participants ?? 0)} of ${shortly(board.threshold)} wallets`] : []),
      ].join(" \u00b7 ")
    : `Top ${MOST_ROWS}`;
  return <SectionStrip title={title} meta={(now > 0 && board && updatedWords(board.pull.at, now)) || undefined} />;
}

function Row({ row, coin, mine, linked, avatarUrl }: { row: Omit<XLeaderboardRow, "xHandle">; coin: BoardCoin | null; mine: boolean; linked: boolean; avatarUrl: string | null }) {
  const share = shareWords(row.share, coin);
  const inside = (
    <>
      <PlaceNumber place={row.rank} />
      <Avatar src={avatarUrl} alt={row.username} size={34} className="!rounded-lg shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 truncate font-bold text-[13px]">@{row.username}</span>
          {mine ? <YouChip /> : null}
        </span>
        <span className="mt-0.5 block truncate text-[11px] font-medium text-ink-500">{drewWords(row)}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block font-extrabold text-green-400 tabular-nums text-[13px]" style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.55)" }}>
          {pointsWords(row.points)}
        </span>
        {share ? (
          <span className="mt-0.5 block text-[11px] font-medium tabular-nums text-ink-400">
            {share.part} &middot; {share.coins}
          </span>
        ) : null}
      </span>
    </>
  );
  const look = cn("flex items-center gap-3 px-3.5 py-2.5 transition-colors", mine ? "bg-green-500/[0.07] ring-1 ring-inset ring-green-400/40 hover:bg-green-500/[0.1]" : "hover:bg-green-500/[0.04]");
  // The Demo switch's people have no page of their own on a desktop (page.tsx LeaderRowShell).
  if (!linked) return <div className={look}>{inside}</div>;
  return (
    <Link href={`/profile/${row.username}`} className={look}>
      {inside}
    </Link>
  );
}

/** Where the viewer stands: their row, or what is missing for one. */
function Mine({ read, me, onConnect }: { read: PreLaunchRead; me: BoardReader | null; onConnect: () => void }) {
  const { board, coin, x } = read;
  const own = board?.me;
  const act = "inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-green-400/50 bg-green-500/10 px-3 py-1.5 text-[12px] font-bold text-green-300 transition hover:bg-green-500/20";
  return (
    <>
      {own && me ? (
        <div className={cn(CARD, "mb-3 overflow-hidden")}>
          <Row row={{ ...me, ...own, userId: me.id }} avatarUrl={me.avatarUrl} coin={coin} mine linked />
        </div>
      ) : null}
      {!read.signedIn ? (
        <div className={cn(CARD, "mb-3 flex items-center gap-3 px-3.5 py-2.5")}>
          <span className="min-w-0 flex-1 text-[12.5px] text-ink-300">Sign in to take part.</span>
          <Link href="/login" className={act}>
            Sign in
          </Link>
        </div>
      ) : x && !x.connected ? (
        <div className={cn(CARD, "mb-3 flex items-center gap-3 px-3.5 py-2.5")}>
          <span role={read.said ? "alert" : undefined} className={cn("min-w-0 flex-1 text-[12.5px]", read.said ? "text-red-400" : "text-ink-300")}>
            {read.said ?? "Connect X to be counted."}
          </span>
          <button type="button" className={act} onClick={onConnect}>
            <XLogo size={11} /> Connect X
          </button>
        </div>
      ) : board && !own ? (
        <div className={cn(CARD, "mb-3 px-3.5 py-2.5 text-[12.5px] text-ink-300")}>
          No scored posts yet. Post with {coin ? `#${coin.hashtag}` : "a coin\u2019s hashtag"}
          {x?.handle ? ` as @${x.handle}` : ""}.
        </div>
      ) : null}
    </>
  );
}

export function PreLaunchBoard({ me }: { me: BoardReader | null }) {
  const read = usePreLaunchBoard(me);
  const { board, coin, x } = read;
  const [asking, setAsking] = useState(false);
  const rows = board?.rows;
  const searching = read.typed.trim() !== "";
  // No coin is open and nobody has been counted: nothing to pick, and nobody to look for.
  const bare = board?.total === 0 && !coin && read.coins.length === 0;
  return (
    <PreLaunchFrame>
      {read.known && !bare ? <Controls read={read} /> : null}
      {read.known && !(bare && board.pull.at === null) ? <Facts read={read} /> : null}
      <div className="px-4 py-4">
        {/* The desktop says first what connecting means (XConnectModal). */}
        {read.known && !searching ? <Mine read={read} me={me} onConnect={() => (x?.configured ? setAsking(true) : read.connect())} /> : null}
        {!rows ? (
          read.failed ? (
            <div className={cn(CARD, "px-6 py-10 text-center text-sm text-ink-400")}>
              We&apos;re having trouble loading the board right now.{" "}
              <button type="button" onClick={read.again} className="font-bold text-white hover:text-green-300">
                Retry
              </button>
            </div>
          ) : (
            <WaitingRows />
          )
        ) : rows.length === 0 ? (
          <div className={cn(CARD, "px-6 py-10 text-center text-sm text-ink-500")}>{searching ? "Nobody by that name." : "No posts to rank yet."}</div>
        ) : (
          <ul className={cn(CARD, "divide-y divide-ink-700 overflow-hidden")}>
            {rows.map((r) => (
              <li key={r.userId}>
                <Row row={r} avatarUrl={r.avatarUrl} coin={coin} mine={r.userId === me?.id} linked={!read.demo || r.userId === me?.id} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {board && rows && rows.length > 0 && !searching ? (
        <div className="border-t border-white/10 px-5 py-2.5 text-center font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-600">
          Top {rows.length} of {board.total.toLocaleString("en-US")} ranked
        </div>
      ) : null}
      <XConnectModal open={asking} onClose={() => setAsking(false)} configured={x?.configured ?? true} />
    </PreLaunchFrame>
  );
}

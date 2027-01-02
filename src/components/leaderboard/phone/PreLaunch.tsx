"use client";

// Pre-Launch: who posts the most on X about a coin before its launch, and the share of its
// pool that comes to. Founder, 2026-12-30: the word with a small X beside it, each person's
// picture beside their weighted score, and a share that is one's points out of everybody's.
// The board of all coins has no shares: each coin's points are of its own pool.

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { ChevronDown, Heart, Info, Loader2, MessageCircle, Search } from "lucide-react";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { useNow } from "@/components/diamonds/phone/parts";
import { usePreLaunchBoard, type BoardCoin, type PreLaunchRead } from "@/components/marketing/usePreLaunchBoard";
import { Find } from "@/components/profile/phone/Find";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { PickSheet } from "@/components/token/phone/TabSheets";
import t from "@/components/token/phone/tokenTabs.module.css";
import { demoExtrasFor } from "@/lib/communities/demo";
import { COUNT_RULES, WHAT_COUNTS, drewWords, pointsWords, shareWords, shortly, tickerWords, updatedWords, type Drawn } from "@/lib/marketing/boardRows";
import { cn } from "@/lib/utils";
import b from "./board.module.css";
import { Listed, PersonLine, somebody } from "./Boards";
import { YourRank } from "./parts";
import s from "./preLaunch.module.css";
import type { Reader } from "./samples";

const ALL = "All campaigns";
const nameOf = (coin: BoardCoin | null) => coin?.name ?? ALL;

function CoinArt({ of }: { of: BoardCoin }) {
  const art = of.art ?? demoExtrasFor(of.ticker);
  return <CommunityArt ticker={of.ticker} motif={art.motif} hue={art.hue} imageUrl={of.imageUrl} tag="tile" />;
}

/** When the posts were last counted. By itself, so that the clock draws nothing else again. */
function Updated({ at }: { at: string | null }) {
  const now = useNow();
  return now === 0 ? null : <span className={s.updated}>{updatedWords(at, now)}</span>;
}

/** What somebody's posts drew. "340 likes" and "41 comments" don't fit beside the score: a
 *  heart and a bubble stand for the words, which are read out. */
function Drew({ of }: { of: Drawn }) {
  return (
    <span className={s.drew}>
      <span className="sr-only">{drewWords(of)}</span>
      <span aria-hidden="true">
        {shortly(of.postCount)} {of.postCount === 1 ? "post" : "posts"}
      </span>
      <span className={s.drewOne} aria-hidden="true">
        <Heart size={12} strokeWidth={2.3} />
        {shortly(of.likes)}
      </span>
      <span className={s.drewOne} aria-hidden="true">
        <MessageCircle size={12} strokeWidth={2.3} />
        {shortly(of.comments)}
      </span>
    </span>
  );
}

function Strip({ read, finding, onPick, onRules, onFind }: { read: PreLaunchRead; finding: boolean; onPick: () => void; onRules: () => void; onFind: () => void }) {
  const { coin, coins, board } = read;
  const at = board?.pull.at ?? null;
  return (
    <div className={s.strip}>
      <button type="button" className={s.coin} disabled={coins.length === 0} aria-haspopup="dialog" onClick={onPick}>
        {coin ? (
          <span className={s.art}>
            <CoinArt of={coin} />
          </span>
        ) : null}
        <span className={s.words}>
          <span className={s.top}>
            <span className={s.name}>{nameOf(coin)}</span>
            {coins.length > 0 ? <ChevronDown size={17} strokeWidth={2.4} aria-hidden="true" /> : null}
          </span>
          {coin || at ? (
            <span className={s.sub}>
              {coin ? <span className={s.tag}>#{coin.hashtag}</span> : null}
              <Updated at={at} />
            </span>
          ) : null}
        </span>
      </button>
      <button type="button" className={s.tool} aria-haspopup="dialog" aria-label="How points work" onClick={onRules}>
        <Info size={18} strokeWidth={2} aria-hidden="true" />
      </button>
      {finding || board?.total !== 0 ? (
        <button type="button" className={cn(s.tool, finding && s.toolOn)} aria-pressed={finding} aria-label="Search" onClick={onFind}>
          <Search size={18} strokeWidth={2.2} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function Note({ words, under, bad = false, children }: { words: string; under?: string; bad?: boolean; children?: ReactNode }) {
  return (
    <div className={s.note}>
      <p className={cn(s.noteWords, bad && s.bad)} role={bad ? "alert" : undefined}>
        {words}
        {under ? <span>{under}</span> : null}
      </p>
      {children}
    </div>
  );
}

/** Where the reader stands: their place, or what is missing for one. */
function Mine({ read, me }: { read: PreLaunchRead; me: Reader | null }) {
  const { board, coin, x } = read;
  const own = board?.me;
  const share = shareWords(own?.share, coin);
  return (
    <>
      {own && me ? (
        <YourRank
          who={me}
          place={own.rank}
          figure={
            <span className={s.figure}>
              <span className={b.up}>{pointsWords(own.points)} points</span>
              {share ? (
                <span className={s.figureShare}>
                  {share.part} &middot; {share.coins}
                </span>
              ) : null}
            </span>
          }
        />
      ) : null}
      {!read.signedIn ? (
        <Note words="Sign in to take part.">
          <Link href="/login" className={s.act}>
            Sign in
          </Link>
        </Note>
      ) : x && !x.connected ? (
        <Note words={read.said ?? "Connect X to be counted."} bad={read.said !== null}>
          <button type="button" className={s.act} aria-busy={read.connecting} onClick={read.connect}>
            {read.connecting ? <Loader2 size={16} className="animate-spin" aria-label="Connecting X" /> : "Connect X"}
          </button>
        </Note>
      ) : board && !own ? (
        <Note words="No scored posts yet." under={`Post with ${coin ? `#${coin.hashtag}` : "a coin\u2019s hashtag"}${x?.handle ? ` as @${x.handle}` : ""}.`} />
      ) : null}
    </>
  );
}

function Rules({ read, onClose }: { read: PreLaunchRead; onClose: () => void }) {
  const { coin, board, x } = read;
  const campaign = coin ? board?.campaign : undefined;
  const facts: [name: string, value: string][] = [
    ...(campaign ? ([["Pool", `${shortly(campaign.poolTokens)} ${tickerWords(campaign.ticker)} \u00b7 ${campaign.allocationBps / 100}% of supply`]] as [string, string][]) : []),
    ...(campaign && board?.threshold ? ([["Wallets needed", `${shortly(board.participants ?? 0)} of ${shortly(board.threshold)}`]] as [string, string][]) : []),
    ...(x?.connected && x.handle ? ([["Your X", `@${x.handle}`]] as [string, string][]) : []),
  ];
  return (
    <ChartSheet title="How points work" onClose={onClose}>
      <ol className={s.counts}>
        {WHAT_COUNTS.map((what, i) => (
          <li key={what}>
            <i>{i + 1}</i>
            {what}
            {i === 0 && coin ? <span>#{coin.hashtag}</span> : null}
          </li>
        ))}
      </ol>
      <ul className={s.rules}>
        {COUNT_RULES.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
      {facts.length > 0 ? (
        <dl className={s.facts}>
          {facts.map(([name, value]) => (
            <div key={name} className={t.line}>
              <dt className={t.lineName}>{name}</dt>
              <span className={t.lineDots} aria-hidden="true" />
              <dd className={t.lineValue}>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </ChartSheet>
  );
}

export function PreLaunch({ me }: { me: Reader | null }) {
  const read = usePreLaunchBoard(me);
  const { coin, coins, board } = read;
  const [finding, setFinding] = useState(false);
  const [sheet, setSheet] = useState<"coins" | "rules" | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const find = () => {
    if (finding) {
      setFinding(false);
      return read.find("");
    }
    // Inside the tap: a phone opens its keyboard for nothing else.
    flushSync(() => setFinding(true));
    field.current?.querySelector("input")?.focus();
  };
  const close = () => setSheet(null);
  return (
    <>
      {read.known ? <Strip read={read} finding={finding} onPick={() => setSheet("coins")} onRules={() => setSheet("rules")} onFind={find} /> : <div className={s.strip} />}
      {finding ? (
        <div ref={field}>
          <Find value={read.typed} onChange={read.find} />
        </div>
      ) : read.known ? (
        <Mine read={read} me={me} />
      ) : null}
      <Listed read={{ data: board?.rows ?? null, failed: read.failed, again: read.again }} words={finding && read.typed.trim() ? "Nobody by that name" : "No posts to rank yet"}>
        {(rows) =>
          rows.map((r) => {
            const share = shareWords(r.share, coin);
            return (
              <PersonLine
                key={r.userId}
                who={somebody({ ...r, id: r.userId })}
                place={r.rank}
                under={<Drew of={r} />}
                right={
                  <>
                    <span className={cn(b.gain, b.up)}>{pointsWords(r.points)}</span>
                    {share ? <span className={b.under}>{share.coins}</span> : null}
                  </>
                }
              />
            );
          })
        }
      </Listed>
      {sheet
        ? createPortal(
            <>
              {sheet === "coins" ? (
                <PickSheet
                  title="Show"
                  options={[...coins.map((c) => ({ key: c.hashtag, label: c.name })), { key: "", label: ALL }]}
                  value={coin?.hashtag ?? ""}
                  onPick={(hashtag) => read.pick(hashtag || null)}
                  onClose={close}
                />
              ) : (
                <Rules read={read} onClose={close} />
              )}
              <ScrollLock />
            </>,
            document.body
          )
        : null}
    </>
  );
}

"use client";

// The alerts themselves: a row of kinds over them, the day they are from, and in each row whose
// picture or which coin, what happened, and when. A tap leads to what it is about; the picture of
// somebody to their drawer (profile/phone/PersonDrawerHost).

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AtSign, Bell, CircleDollarSign, Coins, Gem, Heart, Megaphone, MessageCircle, PenLine, Quote, Radio, Repeat2, Share2, UserPlus, type LucideIcon } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useNow } from "@/components/diamonds/phone/parts";
import { useWorkspaceTokens } from "@/components/feed/creators/useWorkspaceTokens";
import { HomeRow, rowLabelId, useHomeRow } from "@/components/feed/home/HomeRow";
import { Follow } from "@/components/leaderboard/phone/parts";
import type { BoardSamples, Reader } from "@/components/leaderboard/phone/samples";
import { askHomeView } from "@/components/nav/dexView";
import { refreshUnread } from "@/components/notifications/UnreadBadge";
import { openChart, openPosition } from "@/components/profile/phone/openPerson";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { practiceOn } from "@/components/token/phone/practice";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { demoNotifications, type NotificationRowData } from "@/lib/demoNotifications";
import { cn } from "@/lib/utils";
import { ALERT_PILLS, ago, alertOf, byDay, underPill, type AlertMark, type AlertRow } from "./alerts";
import a from "./alerts.module.css";

const PAGE = 50;
const FIRST = `/api/notifications?limit=${PAGE}`;

const MARKS: Readonly<Record<AlertMark, readonly [icon: LucideIcon, colour: string]>> = {
  heart: [Heart, "#fb7185"],
  reply: [MessageCircle, "#4aa8ff"],
  repost: [Repeat2, "#4ade80"],
  quote: [Quote, "#a78bfa"],
  share: [Share2, "#4de6fb"],
  mention: [AtSign, "#fbbf24"],
  post: [PenLine, "#c9d1c9"],
  live: [Radio, "#ff5a67"],
  follow: [UserPlus, "#4de6fb"],
  call: [Megaphone, "#4ade80"],
  coin: [Coins, "#4ade80"],
  gem: [Gem, "#4ade80"],
  thesis: [CircleDollarSign, "#4aa8ff"],
  bell: [Bell, "#fbbf24"],
};

function Mark({ mark }: { mark: AlertMark }) {
  const [Icon, colour] = MARKS[mark];
  return (
    <span className={a.mark} style={{ color: colour }}>
      <Icon size={12} strokeWidth={2.4} fill={mark === "heart" ? "currentColor" : "none"} aria-hidden="true" />
    </span>
  );
}

function Row({ row, now, art, sample }: { row: AlertRow; now: number; /** The coin's own picture, where the row has none. */ art: string | null; sample: boolean }) {
  const router = useRouter();
  const { way, who, on } = row;
  const label = `${row.lead} ${row.says}`.trim();
  const go = () => {
    if (way.to === "chart") openChart(way.on);
    else if (way.to === "position") openPosition(way.username, way.position, way.open);
    else if (way.to === "home") {
      askHomeView(way.list);
      router.push("/feed");
    }
  };
  return (
    <li className={a.row}>
      {way.to === "page" ? <Link href={way.href} className={a.hit} aria-label={label} /> : <button type="button" className={a.hit} aria-label={label} onClick={go} />}
      <span className={cn(a.pic, who && a.picOver)}>
        {who ? (
          <Link href={`/profile/${who.username}`} aria-label={`Open @${who.username}`} tabIndex={-1}>
            <Avatar src={who.avatarUrl} alt={who.name} size={44} className="!rounded-[11px]" />
          </Link>
        ) : on ? (
          <ThesisAssetArt name={on.name} ticker={on.ticker} imageUrl={on.imageUrl ?? art} chain={on.chain} assetClass={on.assetClass} size={44} plate={18} radius={11} />
        ) : (
          <span className={a.house}>
            <SigmaMark size={22} title="" />
          </span>
        )}
        {row.mark ? <Mark mark={row.mark} /> : null}
      </span>
      <span className={a.words}>
        <span className={a.line}>
          <b>{row.lead}</b>
          {row.says ? ` ${row.says}` : ""}
        </span>
        {row.under ? <span className={a.under}>{row.under}</span> : null}
      </span>
      <span className={a.right}>
        <span className={a.when}>
          {row.unread ? <span className={a.dot} role="img" aria-label="New" /> : null}
          {now === 0 ? "" : ago(row.at, now)}
        </span>
        {row.figure ? <span className={cn(a.figure, a[row.figure.tone])}>{row.figure.words}</span> : null}
        {row.newcomer && who ? <Follow who={{ id: who.id, username: who.username, displayName: who.name, avatarUrl: who.avatarUrl, badges: [], place: null, frat: null, follows: sample ? false : null, sample }} className={a.follow} /> : null}
      </span>
    </li>
  );
}

export function AlertList({ me, made }: { me: Reader; /** Null while the samples are made. */ made: BoardSamples | null }) {
  const demo = useDemoMode();
  const now = useNow();
  const pills = useHomeRow("sigma:alerts-kind", ALERT_PILLS);
  const read = useRead<{ notifications?: NotificationRowData[] }>(FIRST);
  const first = read.status === 200 ? (read.data?.notifications ?? null) : null;
  const [older, setOlder] = useState<readonly NotificationRowData[]>([]);
  const [more, setMore] = useState<"some" | "asked" | "none">("some");
  const { every } = useWorkspaceTokens();

  // Looked at is read, as on the desktop's page. What was new stays marked while it is looked at.
  const fresh = first?.some((n) => !n.read) ?? false;
  useEffect(() => {
    if (!fresh || practiceOn()) return;
    void fetch("/api/notifications/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ all: true }) }).then(
      refreshUnread,
      () => undefined // They stay unread, and the next look tries again.
    );
  }, [fresh]);

  // Once for the people they are made of (SampleBoards).
  const [traders, setTraders] = useState<{ of: BoardSamples; rows: readonly AlertRow[] } | null>(null);
  useEffect(() => {
    if (!demo || !made || traders?.of === made) return;
    let live = true;
    void import("./samples").then((m) => live && setTraders({ of: made, rows: m.alertSamples(me.username, made, every, Date.now()) }));
    return () => void (live = false);
  }, [demo, traders, made, every, me.username]);
  // Made once: their ages are counted from now.
  const [cast] = useState(() => demoNotifications(me, demo));
  const samples = useMemo(() => new Set(cast.map((n) => n.id)), [cast]);

  const rows = useMemo(() => {
    if ((demo && !traders) || (!first && !read.failed && read.status === null)) return null;
    const said = [...(first ?? []), ...older, ...cast].flatMap((n) => alertOf(n, me.id) ?? []);
    return underPill([...said, ...(traders?.rows ?? [])], pills.pill);
  }, [demo, traders, first, read.failed, read.status, older, cast, me.id, pills.pill]);

  const pictures = useMemo(() => new Map(every.map((t) => [t.tokenAddress, t.imageUrl])), [every]);

  const last = older[older.length - 1] ?? first?.[first.length - 1];
  const showMore = async () => {
    if (!last || more === "asked") return;
    setMore("asked");
    try {
      const res = await fetch(`/api/notifications?limit=${PAGE}&cursor=${encodeURIComponent(last.createdAt)}`);
      const next = res.ok ? (((await res.json()) as { notifications?: NotificationRowData[] }).notifications ?? null) : null;
      if (next) setOlder((was) => [...was, ...next]);
      setMore(next && next.length < PAGE ? "none" : "some");
    } catch {
      // The button stays, to be pressed again.
      setMore("some");
    }
  };

  return (
    <>
      <HomeRow label="Alerts" listId="alerts" pills={ALERT_PILLS} row={pills} star={false} />
      <div id="alerts" role="tabpanel" aria-labelledby={rowLabelId("alerts", pills)} className={a.list}>
        {!rows ? (
          <WaitingRows rows={7} />
        ) : rows.length === 0 ? (
          read.failed || (read.status !== null && read.status !== 200) ? (
            <ReadAgain onAgain={read.reload} />
          ) : (
            <EmptyList words={pills.pill === "all" ? "No alerts yet" : "Nothing here yet"} />
          )
        ) : (
          byDay(rows, now || Date.now()).map((group) => (
            <section key={group.day} aria-label={group.day}>
              <h2 className={a.day}>{group.day}</h2>
              <ol className={a.rows}>
                {group.rows.map((row) => (
                  <Row key={row.id} row={row} now={now} art={(row.on?.marketMint && pictures.get(row.on.marketMint)) || null} sample={samples.has(row.id)} />
                ))}
              </ol>
            </section>
          ))
        )}
        {rows && first && first.length === PAGE && more !== "none" ? (
          <button type="button" className={a.more} disabled={more === "asked"} onClick={() => void showMore()}>
            {more === "asked" ? "Loading\u2026" : "Show more"}
          </button>
        ) : null}
      </div>
    </>
  );
}

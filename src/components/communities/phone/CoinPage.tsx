"use client";

// A coin's own page on a phone, in the look of somebody's profile (profile/phone/ProfileTop): its
// cover and its picture, what it stands at, who made it and where else it is to be found, and the
// founder's five lists (../TokenProfileTabs). Its chart is a tap away, under Trade.

import { useState, type CSSProperties } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronLeft, Crown, Globe, MessagesSquare, Send } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { useLinkedToken } from "@/components/frats/useLinkedToken";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { XMark } from "@/components/profile/phone/marks";
import f from "@/components/profile/phone/profile.module.css";
import t from "@/components/profile/phone/lists.module.css";
import { Moved } from "@/components/profile/phone/Row";
import { oneLine } from "@/components/profile/phone/worthMath";
import type { TabToken } from "@/components/token/phone/tabToken";
import x from "@/components/token/phone/tokenTabs.module.css";
import { inter } from "@/lib/fonts/inter";
import { cn } from "@/lib/utils";
import type { TokenProfileTab } from "../TokenProfileTabs";
import { CoinArt } from "./CoinArt";
import { CoinHolders } from "./CoinHolders";
import { CoinPosts } from "./CoinPosts";
import { CoinSwaps } from "./CoinSwaps";
import s from "./community.module.css";
import { DevThesis } from "./DevThesis";
import { DevWallet } from "./DevWallet";
import { chartOf, COIN_TABS, coinTab, countsOf, creatorWords, standsAt, webLink, type CoinOf, type Me } from "./rules";
import { useBack } from "./useBack";

/** What it stands at is read again so often. */
const EVERY_MS = 60_000;

function Cover({ url, kind }: { url: string; kind: string | null }) {
  // The desktop's own rule (../CommunityProfile): the kind it was stored with, or how its address ends.
  if (kind === "video" || /\.(mp4|webm|mov)$/i.test(url)) return <video src={url} autoPlay muted loop playsInline className="h-full w-full object-cover" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" className="h-full w-full object-cover" />;
}

/** Where else it is to be found. */
function Links({ of }: { of: CoinOf["socials"] }) {
  const links = [
    { name: "Website", to: webLink(of.website), icon: <Globe size={17} strokeWidth={2} aria-hidden="true" /> },
    { name: "X/Twitter", to: webLink(of.twitter), icon: <XMark size={15} /> },
    { name: "Telegram", to: webLink(of.telegram), icon: <Send size={15} strokeWidth={2} aria-hidden="true" /> },
  ].filter((l) => l.to !== null);
  if (links.length === 0) return null;
  return (
    <div className={s.links}>
      {links.map((l) => (
        <a key={l.name} className={cn(x.link, s.reach)} href={l.to ?? undefined} target="_blank" rel="noopener noreferrer nofollow">
          {l.icon}
          {l.name}
        </a>
      ))}
    </div>
  );
}

function Top({ coin, at }: { coin: CoinOf; at: ReturnType<typeof standsAt> }) {
  const back = useBack();
  const { creator, badges } = coin;
  const counts = countsOf(at, coin.memberCount, coin.holderCount);
  const letters = counts.reduce((n, c) => n + c.value.length + c.name.length + 1, 0);
  return (
    <header className={cn(f.theirs, !coin.bannerUrl && f.bare)}>
      <div className={f.cover}>{coin.bannerUrl ? <Cover url={coin.bannerUrl} kind={coin.bannerMediaType} /> : null}</div>
      <div className={f.rounds}>
        <button type="button" className={cn(f.round, f.first, s.reach)} aria-label="Back" onClick={back}>
          <ChevronLeft size={21} strokeWidth={2.6} aria-hidden="true" />
        </button>
      </div>
      <div className={f.edge}>
        <span className={f.face}>
          <CoinArt ticker={coin.ticker} imageUrl={coin.imageUrl} size={60} />
        </span>
        {coin.chatEnabled === false ? null : (
          <Link href={coin.made === "practice" ? "/c/practice" : `/c/${encodeURIComponent(coin.mint)}`} className={cn(f.square, f.small, s.reach)} aria-label={`${coin.name} chat`}>
            <MessagesSquare size={18} strokeWidth={2.1} aria-hidden="true" />
          </Link>
        )}
        <Link href={chartOf(coin.mint)} className={cn(f.main, f.short, s.reach)}>
          Trade
        </Link>
      </div>
      <div className={f.who}>
        <h1 className={f.name}>
          <span className={f.nameWords}>{coin.name}</span>
        </h1>
        <p className={f.handle}>${coin.ticker}</p>
        {counts.length > 0 ? (
          <p className={f.counts} style={{ "--fit": oneLine(letters, 7.7, 14 * (counts.length - 1) + 11) } as CSSProperties}>
            {counts.map((c) => (
              <span key={c.name} className={f.count}>
                <b>{c.move === undefined ? c.value : <Moved pct={c.move} />}</b> {c.name}
              </span>
            ))}
          </p>
        ) : null}
        <ul className={f.facts} style={{ "--fit": 1 } as CSSProperties}>
          {creator.handle ? (
            <li>
              <Crown size={13} strokeWidth={2.4} color="#facc15" aria-hidden="true" />
              {creator.isReal ? (
                <Link href={`/profile/${encodeURIComponent(creator.handle)}`} className={s.maker}>
                  {creatorWords(creator)}
                </Link>
              ) : (
                creatorWords(creator)
              )}
              {badges.length > 0 ? <BadgeRow badges={badges} size={13} max={3} /> : null}
            </li>
          ) : (
            <li className={f.none}>{creatorWords(creator)}</li>
          )}
        </ul>
        <Links of={coin.socials} />
      </div>
    </header>
  );
}

export function CoinPage({ coin, me }: { coin: CoinOf; me: Me | null }) {
  const demo = useDemoMode();
  const live = useLinkedToken(coin.made === "practice" ? null : coin.mint, EVERY_MS).token;
  // The address says which one is open: on the way back to it the page itself is the one that came first.
  const named = useSearchParams().get("tab");
  const [tab, setTab] = useState(() => coinTab(named));
  const at = standsAt(coin, live);
  // What its samples are made from stays as it first was.
  const [capAtOpen, setCapAtOpen] = useState(at.capUsd);
  if (capAtOpen === null && at.capUsd !== null) setCapAtOpen(at.capUsd);
  const token: TabToken = { kind: coin.made ? "demo" : "launch", chain: live?.launch.chain ?? (coin.mint.startsWith("0x") ? "robinhood" : "solana"), address: coin.mint };
  const asked = { coin, token, demo, capUsd: at.capUsd, priceUsd: at.priceUsd, capAtOpen };
  const pick = (next: TokenProfileTab) => {
    setTab(next);
    window.history.replaceState(null, "", next === "posts" ? window.location.pathname : `?tab=${next}`);
  };
  return (
    <div className={cn(f.root, inter.variable, s.page)}>
      <PhoneGround />
      {/* This box's width is measured (profile.module.css): no drawer goes in it. */}
      <div className={f.fit}>
        <Top coin={coin} at={at} />
      </div>
      <div className={cn(t.tabs, s.five)} role="tablist" aria-label={coin.name}>
        {COIN_TABS.map(({ id, label }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={cn(t.tab, tab === id && t.tabOn)} onClick={() => pick(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className={cn(t.body, s.body)} role="tabpanel">
        {tab === "posts" ? (
          <CoinPosts coin={coin} me={me} />
        ) : tab === "holders" ? (
          <CoinHolders {...asked} me={me} />
        ) : tab === "thesis" ? (
          <DevThesis {...asked} />
        ) : tab === "devwallet" ? (
          <DevWallet {...asked} />
        ) : (
          <CoinSwaps {...asked} />
        )}
      </div>
    </div>
  );
}

"use client";

// What the phone's search finds: live rooms, people, and everything that trades
// (tokens, stocks, perps, NFT collections: token/phone/LinkToken's own search).

import { useDeferredValue, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, RotateCw } from "lucide-react";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import { PanelEmpty } from "@/components/feed/creators/panels/PanelShared";
import { TokenRow } from "@/components/feed/creators/TokenRow";
import { useEnterRoom } from "@/components/liveroom/phone/useEnterRoom";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { useFound } from "@/components/token/phone/LinkToken";
import type { Found } from "@/components/token/phone/linkable";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { useSeen } from "@/components/token/phone/useKeyboardRoom";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyList } from "@/components/ui/EmptyList";
import { LiveFace } from "@/components/ui/LiveFace";
import type { FollowedRoom, RoomPerson } from "@/lib/streams/followedRooms";
import { cn } from "@/lib/utils";
import s from "./search.module.css";

const REST_MS = 200;
const MOST = 30;

interface Person extends RoomPerson {
  badges?: UserBadge[];
}

interface LiveNow {
  id: string;
  title: string;
  backgroundUrl: string | null;
  creator: RoomPerson;
  hosts?: RoomPerson[];
  listenerEstimate?: number;
}

const asRoom = (r: LiveNow): FollowedRoom => ({
  id: r.id,
  title: r.title,
  backgroundUrl: r.backgroundUrl,
  creator: r.creator,
  who: r.creator,
  beside: r.hosts?.find((p) => p.id !== r.creator.id) ?? null,
  others: r.listenerEstimate ?? 0,
});

const nameOf = (p: RoomPerson) => p.displayName ?? p.username;

export function SearchResults({ query, low }: { query: string; /** The box is at the foot of the screen, over the keyboard. */ low?: boolean }) {
  const asked = useDeferredValue(query.trim());
  const handle = asked.replace(/^[@$]+/, "").toLowerCase();
  const [rested, setRested] = useState(handle);
  useEffect(() => {
    const id = window.setTimeout(() => setRested(handle), REST_MS);
    return () => window.clearTimeout(id);
  }, [handle]);
  const { found, waiting, failed, reload } = useFound(asked, true);
  const people = useRead<{ users?: Person[] }>(rested ? `/api/users/search?q=${encodeURIComponent(rested)}&limit=5` : null);
  const live = useRead<{ streams?: LiveNow[] }>("/api/streams/live");
  const rooms = (live.data?.streams ?? []).filter((r) => handle && `${r.title} ${r.creator.username} ${r.creator.displayName ?? ""}`.toLowerCase().includes(handle)).slice(0, 3);
  const users = rested === handle ? (people.data?.users ?? []) : [];
  const { room: keyboard, top } = useSeen();
  const router = useRouter();
  const enter = useEnterRoom();
  const { openTokenSemi, openPerp, portal } = useOpenTokenSemi();

  const open = (f: Found) => {
    if ("open" in f) {
      const { launch, opts } = f.open();
      openTokenSemi(launch, opts);
    } else if (f.asset.assetClass === "PERP") openPerp(f.asset.key);
    else router.push(`/diamonds?tab=collections&one=${encodeURIComponent(f.asset.key)}`);
  };

  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.body), []);
  if (!host) return null;
  const none = rooms.length + users.length + found.length === 0;
  return createPortal(
    <div className={cn(s.found, low && s.foundLow, portal !== null && s.behind)} aria-label="Search results">
      <div className={s.list} style={low ? { paddingTop: top, paddingBottom: Math.max(170, keyboard + 80) } : { paddingBottom: keyboard > 0 ? keyboard + 24 : undefined }}>
        {rooms.length > 0 ? (
          <section aria-label="Live rooms">
            <h2 className={s.kind}>Live</h2>
            {rooms.map((r) => (
              <button key={r.id} type="button" className={s.row} onClick={() => enter(asRoom(r))}>
                <LiveFace at={{ host: true, room: r }}>
                  <Avatar src={r.creator.avatarUrl} alt={nameOf(r.creator)} size={42} />
                </LiveFace>
                <span className={s.words}>
                  <span className={s.name}>
                    <span className="truncate">{r.title}</span>
                  </span>
                  <span className={s.sub}>
                    {nameOf(r.creator)} • {countCompact(r.listenerEstimate ?? 0)} listening
                  </span>
                </span>
              </button>
            ))}
          </section>
        ) : null}
        {users.length > 0 ? (
          <section aria-label="People">
            <h2 className={s.kind}>People</h2>
            {users.map((p) => (
              <Link key={p.id} href={`/profile/${p.username}`} className={s.row}>
                <Avatar src={p.avatarUrl} alt={nameOf(p)} size={42} />
                <span className={s.words}>
                  <span className={s.name}>
                    <span className="truncate">{nameOf(p)}</span>
                    {p.badges && p.badges.length > 0 ? <BadgeRow badges={p.badges} size={14} /> : null}
                  </span>
                  <span className={s.sub}>@{p.username}</span>
                </span>
              </Link>
            ))}
          </section>
        ) : null}
        {found.length > 0 ? (
          <section aria-label="Tokens">
            <h2 className={s.kind}>Tokens</h2>
            {found.slice(0, MOST).map((f) => (
              <TokenRow key={f.row.key} token={f.row} selected={false} figure={f.figure} onOpen={() => open(f)} />
            ))}
          </section>
        ) : null}
        {!none ? null : waiting || people.loading || rested !== handle ? (
          <div className={s.wait}>
            <Loader2 size={18} className="animate-spin" aria-label="Loading" />
          </div>
        ) : failed ? (
          <PanelEmpty title="Couldn't load the search" action={{ label: "Retry", icon: <RotateCw size={13} />, onClick: reload }} />
        ) : (
          <EmptyList words={`Nothing by the name ${asked}`} />
        )}
      </div>
      {portal}
      <ScrollLock />
    </div>,
    host
  );
}

"use client";

// Direct Messages: the reader's conversations, newest first, with a search over all of them and a
// new one at its end. The same conversations as the desktop's list (messages/useConversations).

import { useState } from "react";
import Link from "next/link";
import { Search, SquarePen } from "lucide-react";
import { useNow } from "@/components/diamonds/phone/parts";
import { NewMessage } from "@/components/messages/phone/NewMessage";
import { convName, useConversations } from "@/components/messages/useConversations";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import { ago } from "./alerts";
import a from "./alerts.module.css";

export function Messages() {
  const [query, setQuery] = useState("");
  const [writing, setWriting] = useState(false);
  const now = useNow();
  const c = useConversations({ query });
  return (
    <>
      <div className={a.find}>
        <label className={a.search}>
          <Search size={17} strokeWidth={2.2} aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search your messages" autoComplete="off" />
        </label>
        <button type="button" className={a.write} aria-label="New message" onClick={() => setWriting(true)}>
          <SquarePen size={20} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      <div className={a.list} role="tabpanel" aria-label="Direct Messages">
        {c.loading ? (
          <WaitingRows rows={7} />
        ) : c.visible.length === 0 ? (
          c.loadError && !c.q ? (
            <ReadAgain onAgain={c.retry} />
          ) : (
            <EmptyList words={c.q ? "Nobody by that name" : "No messages yet"} />
          )
        ) : (
          <ol className={a.rows}>
            {c.visible.map((one) => {
              const [first, second] = one.others;
              return (
                <li key={one.id} className={cn(a.row, a.talk)}>
                  <Link href={`/messages/${one.id}`} className={a.hit} aria-label={`Open ${convName(one)}`} />
                  <span className={a.pic}>
                    {one.isGroup ? (
                      <>
                        <Avatar src={first?.avatarUrl} alt="" size={31} className="!rounded-[8px]" />
                        <span className={a.second}>
                          <Avatar src={second?.avatarUrl} alt="" size={31} className="!rounded-[8px]" />
                        </span>
                      </>
                    ) : (
                      <Avatar src={first?.avatarUrl} alt={first?.username ?? ""} size={48} className="!rounded-[12px]" />
                    )}
                  </span>
                  <span className={a.words}>
                    <span className={a.nameLine}>
                      <b>{convName(one)}</b>
                      {!one.isGroup && first?.badges?.length ? <BadgeRow badges={first.badges} size={14} max={2} /> : null}
                    </span>
                    <span className={cn(a.under, one.unread && a.new)}>{one.lastMessage ? `${one.lastMessage.fromMe ? "You: " : ""}${one.lastMessage.body}` : "Say hi"}</span>
                  </span>
                  <span className={a.right}>
                    <span className={a.when}>{one.lastMessage && now !== 0 ? ago(Date.parse(one.lastMessage.createdAt), now) : ""}</span>
                    {one.unread ? <span className={cn(a.dot, a.dotLow)} role="img" aria-label="New" /> : null}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        {!c.q && c.nextCursor ? (
          <button type="button" className={a.more} disabled={c.loadingMore} onClick={() => void c.loadOlder()}>
            {c.loadingMore ? "Loading\u2026" : "Show more"}
          </button>
        ) : null}
      </div>
      {writing ? <NewMessage onClose={() => setWriting(false)} /> : null}
    </>
  );
}

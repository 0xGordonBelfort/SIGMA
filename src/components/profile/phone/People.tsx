"use client";

// Who follows them, and whom they follow: one drawer with both, a search in it
// and a Follow button on each. The desktop's window (FollowListModal) reads the
// same two routes.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { PANE } from "@/components/token/phone/TargetField";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { Avatar } from "@/components/ui/Avatar";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { setFollow } from "./follow";
import p from "./people.module.css";
import { TallSheet } from "./TallSheet";

export type PeopleKind = "followers" | "following";

interface Somebody {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: UserBadge[];
  viewerFollows: boolean;
}
interface Page {
  users?: Somebody[];
  nextCursor?: string | null;
}

/** One list, a page at a time. */
function usePeople(username: string, kind: PeopleKind, words: string) {
  const at = `/api/users/${encodeURIComponent(username)}/${kind}?limit=30${words ? `&q=${encodeURIComponent(words)}` : ""}`;
  const [list, setList] = useState<{ at: string; users: Somebody[]; next: string | null } | null>(null);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const more = useRef(false);
  useEffect(() => {
    const stop = new AbortController();
    setFailed(false);
    fetch(at, { signal: stop.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const page = (await r.json()) as Page;
        setList({ at, users: page.users ?? [], next: page.nextCursor ?? null });
      })
      .catch(() => {
        if (!stop.signal.aborted) setFailed(true);
      });
    return () => stop.abort();
  }, [at, turn]);
  const now = list?.at === at ? list : null;
  const onEnd = () => {
    if (!now?.next || more.current) return;
    more.current = true;
    fetch(`${at}&cursor=${encodeURIComponent(now.next)}`)
      .then((r) => (r.ok ? (r.json() as Promise<Page>) : null))
      .then((page) => {
        if (!page) return;
        setList((was) => {
          if (!was || was.at !== at) return was;
          // Somebody new at the top moves everyone else down a place.
          const seen = new Set(was.users.map((u) => u.id));
          return { ...was, users: [...was.users, ...(page.users ?? []).filter((u) => !seen.has(u.id))], next: page.nextCursor ?? null };
        });
      })
      // The next scroll asks again.
      .catch(() => undefined)
      .finally(() => {
        more.current = false;
      });
  };
  const mark = (id: string, viewerFollows: boolean) => setList((was) => was && { ...was, users: was.users.map((u) => (u.id === id ? { ...u, viewerFollows } : u)) });
  return { users: now?.users ?? null, failed: failed && !now, again: () => setTurn((n) => n + 1), onEnd, mark };
}

export function People({ username, start, counts, viewerUserId, onClose }: { username: string; start: PeopleKind; counts: Record<PeopleKind, number>; viewerUserId: string | null; onClose: () => void }) {
  const [kind, setKind] = useState<PeopleKind>(start);
  const [typed, setTyped] = useState("");
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const { users, failed, again, onEnd, mark } = usePeople(username, kind, words);
  const keyboard = useKeyboardRoom();
  useEffect(() => {
    const id = window.setTimeout(() => setWords(typed.trim()), 200);
    return () => window.clearTimeout(id);
  }, [typed]);
  const follow = async (u: Somebody) => {
    if (busy) return;
    setBusy(u.id);
    mark(u.id, !u.viewerFollows);
    const no = await setFollow(u.username, !u.viewerFollows);
    setBusy(null);
    if (no) {
      mark(u.id, u.viewerFollows);
      toast(no);
    }
  };
  return (
    <TallSheet
      label={kind === "followers" ? "Followers" : "Following"}
      room={keyboard}
      onEnd={onEnd}
      onClose={onClose}
      over={
        <>
          <div className={p.kinds} role="tablist">
            {(["followers", "following"] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={k === kind} className={cn(p.kind, k === kind && p.kindOn)} onClick={() => setKind(k)}>
                {k === "followers" ? "Followers" : "Following"} <span className={p.many}>{countCompact(counts[k])}</span>
              </button>
            ))}
          </div>
          <div className={cn(p.find, PANE)}>
            <Search size={16} strokeWidth={2.4} aria-hidden="true" />
            <input
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Search"
              aria-label="Search this list"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
            {typed ? (
              <button type="button" aria-label="Clear the search" onClick={() => setTyped("")}>
                <X size={16} strokeWidth={2.4} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </>
      }
    >
            {users === null ? (
              failed ? (
                <ReadAgain onAgain={again} />
              ) : (
                <div className={p.wait}>
                  <Loader2 size={18} className="animate-spin" aria-label="Loading" />
                </div>
              )
            ) : users.length === 0 ? (
              <EmptyList words={words ? "Nobody by that name" : kind === "followers" ? "No followers yet" : "Not following anyone yet"} />
            ) : (
              users.map((u) => (
                <div key={u.id} className={p.row}>
                  <Link href={`/profile/${u.username}`} className={p.who} onClick={(e) => e.defaultPrevented || onClose()}>
                    <Avatar src={u.avatarUrl} alt={u.username} size={46} className="!rounded-[10px]" />
                    <span className={p.words}>
                      <span className={p.name}>
                        <span className={p.nameWords}>{u.displayName || `@${u.username}`}</span>
                        {u.badges?.length ? <BadgeRow badges={u.badges} size={15} /> : null}
                      </span>
                      <span className={p.handle}>@{u.username}</span>
                    </span>
                  </Link>
                  {u.id === viewerUserId ? null : (
                    <button type="button" className={cn(p.follow, u.viewerFollows && p.followed)} aria-pressed={u.viewerFollows} disabled={busy === u.id} onClick={() => void follow(u)}>
                      {u.viewerFollows ? "Following" : "Follow"}
                    </button>
                  )}
                </div>
              ))
            )}
    </TallSheet>
  );
}

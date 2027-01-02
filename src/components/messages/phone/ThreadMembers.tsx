"use client";

// Who is in a group, on a phone, in our drawer: everybody leads to their own, more people come in,
// and the reader can go. The desktop has a window for it (../GroupMembersModal) and the way out in
// the thread's head. Taking more in and going are one slide each.

import { useState } from "react";
import Link from "next/link";
import { Check, ChevronLeft, Loader2, UserPlus, X } from "lucide-react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { Find } from "@/components/profile/phone/Find";
import p from "@/components/profile/phone/people.module.css";
import { theReader } from "@/components/profile/phone/reader";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { practiceOn } from "@/components/token/phone/practice";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { EmptyList } from "@/components/token/phone/TabParts";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { Avatar } from "@/components/ui/Avatar";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { addMembersFailureMessage } from "../GroupMembersModal";
import { usePeopleSearch, usePeopleSuggestions, type Person } from "../usePeoplePicker";
import n from "./newMessage.module.css";
import { nameOf, type ThreadUser } from "./threadLines";
import s from "./thread.module.css";

interface Props {
  id: string;
  me: string;
  name: string;
  others: readonly ThreadUser[];
  /** One of the demo switch's own groups: nobody is taken in, and nobody goes. */
  fixed: boolean;
  onAdded: (others: ThreadUser[]) => void;
  onLeft: () => void;
  onClose: () => void;
}

function Member({ of: o, name }: { of: Omit<ThreadUser, "id" | "displayName">; name: string }) {
  return (
    <Link href={`/profile/${o.username}`} className={cn(p.row, n.row)}>
      <Avatar src={o.avatarUrl} alt={o.username} size={46} className="!rounded-[10px]" />
      <span className={p.words}>
        <span className={p.name}>
          <span className={p.nameWords}>{name}</span>
          {o.badges?.length ? <BadgeRow badges={o.badges} size={15} max={2} /> : null}
        </span>
        <span className={p.handle}>@{o.username}</span>
      </span>
    </Link>
  );
}

export function ThreadMembers(props: Props) {
  const { id, name, others, fixed, onLeft, onClose } = props;
  const reader = theReader();
  const [adding, setAdding] = useState(false);
  const [leaving, setLeaving] = useState<"asked" | "going" | null>(null);
  if (adding) return <AddPeople {...props} onBack={() => setAdding(false)} />;

  const go = async () => {
    setLeaving("going");
    const res = practiceOn() ? null : await fetch(`/api/conversations/${id}/participants/me`, { method: "DELETE" }).catch(() => undefined);
    if (res === null || res?.ok) return onLeft();
    setLeaving("asked");
    toast("Couldn't leave the group. Try again.");
  };
  return (
    <TallSheet
      label={name}
      onClose={onClose}
      over={
        <div className={s.over}>
          <h2>{name}</h2>
        </div>
      }
      foot={
        fixed ? null : (
          <div className={s.ways}>
            {leaving ? (
              <SlideToConfirm label={leaving === "going" ? "Leaving\u2026" : "Slide to leave"} side="sell" ready busy={leaving === "going"} onConfirm={() => void go()} />
            ) : (
              <button type="button" className={s.leave} onClick={() => setLeaving("asked")}>
                Leave group
              </button>
            )}
          </div>
        )
      }
    >
      {fixed ? null : (
        <button type="button" className={cn(p.row, n.row)} onClick={() => setAdding(true)}>
          <span className={n.icon}>
            <UserPlus size={20} strokeWidth={2.1} aria-hidden="true" />
          </span>
          <span className={p.words}>
            <span className={p.name}>Add people</span>
          </span>
        </button>
      )}
      <h3 className={n.over}>{others.length + 1} members</h3>
      {reader ? <Member of={reader} name="You" /> : null}
      {others.map((o) => (
        <Member key={o.id} of={o} name={nameOf(o)} />
      ))}
    </TallSheet>
  );
}

function AddPeople({ id, me, others, onAdded, onBack, onClose }: Props & { onBack: () => void }) {
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<readonly Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const keyboard = useKeyboardRoom();
  const words = typed.trim().replace(/^@/, "");
  const { people: known, loading } = usePeopleSuggestions();
  const { results, searching } = usePeopleSearch(words);
  // Who is in it already is not offered again.
  const has = new Set([me, ...others.map((o) => o.id)]);
  const rows = (words ? results : known).filter((u) => !has.has(u.id));
  const inIt = (u: Person) => picked.some((x) => x.id === u.id);
  const turn = (u: Person) => setPicked((was) => (was.some((x) => x.id === u.id) ? was.filter((x) => x.id !== u.id) : [...was, u]));

  const add = async () => {
    if (practiceOn()) {
      onAdded([...others, ...picked]);
      return onBack();
    }
    setBusy(true);
    setRefused(null);
    try {
      const res = await fetch(`/api/conversations/${id}/participants`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userIds: picked.map((x) => x.id) }) });
      const said = (await res.json().catch(() => null)) as { others?: ThreadUser[]; error?: string } | null;
      if (res.ok && Array.isArray(said?.others)) {
        onAdded(said.others);
        return onBack();
      }
      setRefused(addMembersFailureMessage(res.status, said?.error));
    } catch {
      setRefused("Couldn't reach Sigma. Check your connection and try again.");
    }
    setBusy(false);
  };
  return (
    <TallSheet
      label="Add people"
      onClose={onClose}
      over={
        <>
          <div className={n.head}>
            <button type="button" className={n.back} aria-label="Back" onClick={onBack}>
              <ChevronLeft size={22} strokeWidth={2.2} aria-hidden="true" />
            </button>
            <h2>Add people</h2>
          </div>
          <Find value={typed} onChange={setTyped} />
          {picked.length > 0 ? (
            <div className={n.crew}>
              {picked.map((u) => (
                <button key={u.id} type="button" className={n.one} aria-label={`Take @${u.username} out`} onClick={() => turn(u)}>
                  <Avatar src={u.avatarUrl} alt={u.username} size={40} className="!rounded-[10px]" />
                  <span className={n.out} aria-hidden="true">
                    <X size={10} strokeWidth={3.4} />
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          {refused ? (
            <p role="alert" className={n.refused}>
              {refused}
            </p>
          ) : null}
        </>
      }
      foot={
        <div className={n.foot} style={keyboard > 0 ? { paddingBottom: keyboard + 12 } : undefined}>
          <SlideToConfirm label={busy ? "Adding\u2026" : "Slide to add"} side="buy" ready={picked.length > 0} busy={busy} onConfirm={() => void add()} onBlockedTap={() => toast("Pick somebody first.")} />
        </div>
      }
    >
      {rows.length === 0 ? (
        (words ? searching : loading) ? (
          <div className={p.wait}>
            <Loader2 size={18} className="animate-spin" aria-label="Loading" />
          </div>
        ) : (
          <EmptyList words={words ? "Nobody by that name" : "Search for somebody to add"} />
        )
      ) : (
        rows.map((u) => (
          <button key={u.id} type="button" className={cn(p.row, n.row)} role="checkbox" aria-checked={inIt(u)} onClick={() => turn(u)}>
            <Avatar src={u.avatarUrl} alt={u.username} size={46} className="!rounded-[10px]" />
            <span className={p.words}>
              <span className={p.name}>
                <span className={p.nameWords}>{u.displayName ?? u.username}</span>
              </span>
              <span className={p.handle}>@{u.username}</span>
            </span>
            <span className={cn(n.check, inIt(u) && n.checkOn)} aria-hidden="true">
              {inIt(u) ? <Check size={16} strokeWidth={3.2} /> : null}
            </span>
          </button>
        ))
      )}
    </TallSheet>
  );
}

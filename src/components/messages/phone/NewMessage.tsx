"use client";

// New message on a phone, in our drawer: the people the reader follows and who follow them, a
// search over everybody, and a group of several. The desktop has a window (../NewMessageModal).

import { useState } from "react";
import { Check, ChevronLeft, Loader2, Users, X } from "lucide-react";
import { Find } from "@/components/profile/phone/Find";
import p from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { practiceOn } from "@/components/token/phone/practice";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { EmptyList } from "@/components/token/phone/TabParts";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { Avatar } from "@/components/ui/Avatar";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { usePeopleSearch, usePeopleSuggestions, type Person } from "../usePeoplePicker";
import { GROUP, useStartChat } from "../useStartChat";
import n from "./newMessage.module.css";

const NAME_MAX = 80;

export function NewMessage({ onClose }: { onClose: () => void }) {
  const [typed, setTyped] = useState("");
  /** Who is in the group being made. Null: a message to one person. */
  const [group, setGroup] = useState<readonly Person[] | null>(null);
  const [title, setTitle] = useState("");
  const keyboard = useKeyboardRoom();
  const words = typed.trim().replace(/^@/, "");
  const { people: known, loading } = usePeopleSuggestions();
  const { results, searching } = usePeopleSearch(words);
  const { creating, error, openDM, createGroup } = useStartChat(onClose);
  const rows = words ? results : known;
  const inIt = (u: Person) => group?.some((g) => g.id === u.id) ?? false;
  const turn = (u: Person) => setGroup((was) => (was?.some((g) => g.id === u.id) ? was.filter((g) => g.id !== u.id) : [...(was ?? []), u]));
  const pick = (u: Person) => {
    if (group) return turn(u);
    // A practice run writes to nobody (token/phone/practice).
    if (practiceOn()) return onClose();
    void openDM(u);
  };
  return (
    <TallSheet
      label={group ? "New group" : "New message"}
      room={group ? 0 : keyboard}
      onClose={onClose}
      over={
        <>
          <div className={n.head}>
            {group ? (
              <button
                type="button"
                className={n.back}
                aria-label="Back"
                onClick={() => {
                  setGroup(null);
                  setTyped("");
                }}
              >
                <ChevronLeft size={22} strokeWidth={2.2} aria-hidden="true" />
              </button>
            ) : null}
            <h2>{group ? "New group" : "New message"}</h2>
          </div>
          <Find value={typed} onChange={setTyped} />
          {group?.length ? (
            <div className={n.crew}>
              {group.map((u) => (
                <button key={u.id} type="button" className={n.one} aria-label={`Take @${u.username} out`} onClick={() => turn(u)}>
                  <Avatar src={u.avatarUrl} alt={u.username} size={40} className="!rounded-[10px]" />
                  <span className={n.out} aria-hidden="true">
                    <X size={10} strokeWidth={3.4} />
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className={n.refused}>
              {error}
            </p>
          ) : null}
        </>
      }
      foot={
        group ? (
          <div className={n.foot} style={keyboard > 0 ? { paddingBottom: keyboard + 12 } : undefined}>
            <input className={n.name} value={title} maxLength={NAME_MAX} placeholder="Name the group" aria-label="Group name" autoComplete="off" onChange={(e) => setTitle(e.target.value)} />
            <SlideToConfirm
              label={creating === GROUP ? "Creating\u2026" : "Slide to create"}
              side="buy"
              ready={group.length >= 2}
              busy={creating === GROUP}
              onConfirm={() => (practiceOn() ? onClose() : void createGroup(group, title))}
              onBlockedTap={() => toast("A group is two people or more.")}
            />
          </div>
        ) : null
      }
    >
      {!group && !words ? (
        <>
          <button type="button" className={cn(p.row, n.row)} onClick={() => setGroup([])}>
            <span className={n.icon}>
              <Users size={20} strokeWidth={2.1} aria-hidden="true" />
            </span>
            <span className={p.words}>
              <span className={p.name}>New group</span>
            </span>
          </button>
          {known.length > 0 ? <h3 className={n.over}>Suggested</h3> : null}
        </>
      ) : null}
      {rows.length === 0 ? (
        (words ? searching : loading) ? (
          <div className={p.wait}>
            <Loader2 size={18} className="animate-spin" aria-label="Loading" />
          </div>
        ) : (
          <EmptyList words={words ? "Nobody by that name" : "Search for somebody to write to"} />
        )
      ) : (
        rows.map((u) => (
          <button key={u.id} type="button" className={cn(p.row, n.row)} {...(group ? { role: "checkbox", "aria-checked": inIt(u) } : {})} disabled={!group && creating !== null} onClick={() => pick(u)}>
            <Avatar src={u.avatarUrl} alt={u.username} size={46} className="!rounded-[10px]" />
            <span className={p.words}>
              <span className={p.name}>
                <span className={p.nameWords}>{u.displayName ?? u.username}</span>
              </span>
              <span className={p.handle}>@{u.username}</span>
            </span>
            {group ? (
              <span className={cn(n.check, inIt(u) && n.checkOn)} aria-hidden="true">
                {inIt(u) ? <Check size={16} strokeWidth={3.2} /> : null}
              </span>
            ) : creating === u.id ? (
              <Loader2 size={17} className="animate-spin" aria-label="Opening" />
            ) : null}
          </button>
        ))
      )}
    </TallSheet>
  );
}

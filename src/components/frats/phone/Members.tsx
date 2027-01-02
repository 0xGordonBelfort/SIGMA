"use client";

// Who is in a frat, in the phone's own drawer (the desktop has a panel, frats/MembersPanel).
// Everybody leads to their own. Whoever founded it takes people in and off: what they change waits
// in the drawer until one slide saves it, and what the server will not have is said over the slide.

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, Loader2, UsersRound } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { usePeopleSearch, usePeopleSuggestions } from "@/components/messages/usePeoplePicker";
import { wearing } from "@/components/liveroom/phone/marks";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { Find } from "@/components/profile/phone/Find";
import p from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { EmptyList } from "@/components/token/phone/TabParts";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { Avatar } from "@/components/ui/Avatar";
import { FRAT_MAX_MEMBERS, FRAT_POOL, type FratMemberVM, type FratVM } from "@/lib/frats/demo";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { edited, FEW_WORDS, FULL_WORDS, heldBack, isFounder, marksOn, membersWords, nameOn, NO_EDIT, settled, toggled, type Edit, type Somebody } from "./frat";
import s from "./frats.module.css";
import { MemberRow, MemberWords, PayoutsWords } from "./parts";
import type { TheFrat } from "./useFrat";

/** Somebody else can come or go while the founder changes the list (the desktop asks as often). */
const AGAIN_MS = 10_000;

interface Row extends Somebody {
  /** As their page has it: a seat keeps the name they were added under. */
  shown: string;
}

const rowOf = (m: FratMemberVM): Row => ({ handle: m.handle, shown: nameOn(m), name: m.displayName, avatarUrl: m.avatarUrl, badges: m.badges });

/** Everybody there is to take in, those who are in it first. Typing looks through both. */
function useRows(frat: FratVM, typed: string): { rows: Row[]; waiting: boolean } {
  const demo = useDemoMode();
  const words = typed.trim().replace(/^@/, "").toLowerCase();
  const { people: known, loading } = usePeopleSuggestions();
  const { results, searching } = usePeopleSearch(words);
  // A row that was ticked off stays where it is: the members as they were when this was opened.
  const [first] = useState(frat.members);
  const rows = useMemo(() => {
    const members = [...first, ...frat.members.filter((m) => !first.some((f) => f.handle === m.handle))].filter((m) => !m.founder);
    const inIt = new Set(frat.members.flatMap((m) => (m.userId ? [m.userId] : [])));
    const real = (words ? results : known).filter((u) => !inIt.has(u.id)).map((u): Row => ({ handle: u.username, shown: u.username, name: u.displayName ?? u.username, avatarUrl: u.avatarUrl, badges: (u as { badges?: UserBadge[] }).badges }));
    const cast = demo ? FRAT_POOL.map((u): Row => ({ handle: u.handle, shown: u.handle, name: u.displayName, avatarUrl: u.avatarUrl, badges: wearing(u.handle, u.badges) })) : [];
    const seen = new Set(frat.members.filter((m) => m.founder).map((m) => m.handle.toLowerCase()));
    return [...members.map(rowOf), ...real, ...cast].filter((u) => {
      const key = u.handle.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return !words || key.includes(words) || u.shown.toLowerCase().includes(words) || u.name.toLowerCase().includes(words);
    });
  }, [words, results, known, demo, first, frat.members]);
  return { rows, waiting: words ? searching : loading };
}

function Choose({ frat, edit, typed, onTurn }: { frat: FratVM; edit: Edit; typed: string; onTurn: (who: Somebody) => void }) {
  const { rows, waiting } = useRows(frat, typed);
  const next = edited(frat.members, edit);
  const founder = frat.members.find((m) => m.founder);
  return (
    <>
      {founder && !typed.trim() ? (
        <div className={p.row}>
          <MemberWords m={founder} />
        </div>
      ) : null}
      {rows.map((u) => {
        const on = next.some((m) => m.handle.toLowerCase() === u.handle.toLowerCase());
        const marks = marksOn(u);
        return (
          <button key={u.handle} type="button" role="checkbox" aria-checked={on} className={cn(p.row, s.row)} onClick={() => (on || next.length < FRAT_MAX_MEMBERS ? onTurn(u) : toast(FULL_WORDS))}>
            <Avatar src={u.avatarUrl} alt={u.shown} size={46} className="!rounded-[10px]" />
            <span className={p.words}>
              <span className={p.name}>
                <span className={p.nameWords}>{u.name}</span>
                {marks.length > 0 ? <BadgeRow badges={marks} size={15} max={2} /> : null}
              </span>
              <span className={p.handle}>@{u.shown}</span>
            </span>
            <span className={cn(s.check, on && s.checkOn)} aria-hidden="true">
              {on ? <Check size={16} strokeWidth={3.2} /> : null}
            </span>
          </button>
        );
      })}
      {waiting ? (
        <div className={p.wait}>
          <Loader2 size={18} className="animate-spin" aria-label="Loading" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyList words={typed.trim() ? "Nobody by that name" : "Search for somebody to add"} />
      ) : null}
    </>
  );
}

export function Members({ the, onClose }: { the: TheFrat; onClose: () => void }) {
  const { frat, role, reread, save } = the;
  /** Null while the list is only looked at. */
  const [edit, setEdit] = useState<Edit | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [no, setNo] = useState<string | null>(null);
  const keyboard = useKeyboardRoom();
  const managing = edit !== null;

  useEffect(() => void reread(), [reread]);
  useEffect(() => {
    if (!managing) return;
    const timer = setInterval(() => document.visibilityState === "visible" && void reread(), AGAIN_MS);
    return () => clearInterval(timer);
  }, [managing, reread]);

  if (!frat) return null;
  const many = edit ? edited(frat.members, edit).length : frat.members.length;
  const stops = edit ? heldBack(frat.members, edit) : null;
  const need = no ?? (stops === "few" ? FEW_WORDS : stops === "full" ? FULL_WORDS : null);
  const done = () => {
    setEdit(null);
    setTyped("");
    setNo(null);
  };
  const send = async () => {
    if (!edit || busy) return;
    setBusy(true);
    setNo(null);
    const refused = await save(settled(frat.members, edit));
    setBusy(false);
    if (refused) setNo(refused);
    else done();
  };
  return (
    <TallSheet
      label="Members"
      room={edit ? 0 : keyboard}
      onClose={onClose}
      over={
        <>
          <div className={s.over}>
            {edit ? (
              <button type="button" className={s.back} aria-label="Back" onClick={done}>
                <ChevronLeft size={23} strokeWidth={2.3} aria-hidden="true" />
              </button>
            ) : null}
            <h2>{membersWords(many)}</h2>
            {edit ? null : <PayoutsWords frat={frat} />}
          </div>
          {edit ? <Find value={typed} onChange={setTyped} /> : null}
        </>
      }
      foot={
        edit ? (
          <div className={s.foot} style={keyboard > 0 ? { paddingBottom: keyboard + 12 } : undefined}>
            {need ? (
              <p className={cn(s.need, no && s.no)} role={no ? "alert" : undefined}>
                {need}
              </p>
            ) : null}
            <SlideToConfirm label={busy ? "Saving\u2026" : "Slide to save"} side="buy" ready={stops === null} busy={busy} onConfirm={() => void send()} />
          </div>
        ) : null
      }
    >
      {edit ? (
        <Choose
          frat={frat}
          edit={edit}
          typed={typed}
          onTurn={(who) => {
            if (busy) return;
            setNo(null);
            setEdit(toggled(frat.members, edit, who));
          }}
        />
      ) : (
        <>
          {isFounder(role) ? (
            <button type="button" className={cn(p.row, s.row)} onClick={() => setEdit(NO_EDIT)}>
              <span className={s.icon}>
                <UsersRound size={20} strokeWidth={2.1} aria-hidden="true" />
              </span>
              <span className={p.words}>
                <span className={p.name}>Manage members</span>
              </span>
            </button>
          ) : null}
          {frat.members.map((m) => (
            <MemberRow key={m.handle} frat={frat} m={m} />
          ))}
        </>
      )}
    </TallSheet>
  );
}

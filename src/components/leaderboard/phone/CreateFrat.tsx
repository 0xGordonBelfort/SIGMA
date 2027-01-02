"use client";

// Create a frat, on the founder's picture of 2026-12-30: a cover and a picture with a pencil on
// each, its name, what it is about, and who is in it. What makes one is the desktop's own form
// (communities/CreateDockPanel): three letters of a name and two more members, three people with
// whoever makes it, and the slide sends it to the same route.
//
// A practice run (token/phone/practice) keeps what was picked and sends nothing.

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronLeft, ChevronRight, ImagePlus, Loader2, Pencil, Users, X } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { PICTURES, usePicture } from "@/components/create/phone/picture";
import { usePeopleSearch, usePeopleSuggestions } from "@/components/messages/usePeoplePicker";
import { Find } from "@/components/profile/phone/Find";
import people from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { practiceOn } from "@/components/token/phone/practice";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { EmptyList } from "@/components/token/phone/TabParts";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { Avatar } from "@/components/ui/Avatar";
import { FRAT_MAX_MEMBERS, FRAT_MIN_MEMBERS, FRAT_POOL } from "@/lib/frats/demo";
import { inter } from "@/lib/fonts/inter";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import c from "./frat.module.css";
import type { Reader } from "./samples";

interface Pick {
  handle: string;
  name: string;
  avatarUrl: string | null;
}

const NAME_MAX = 32;
const ABOUT_MAX = 60;
const GRAPHIC = "/api/upload/syndicate-graphic";

/** What the route refuses, in words. */
function refusal(status: number, code: string | undefined): string {
  if (status === 401) return "You're signed out. Sign in first.";
  if (status === 429) return "Slow down a moment, then try again.";
  if (code === "NAME_LENGTH") return "A name has 3 to 32 letters.";
  if (code === "BAD_MEMBER" || code === "BAD_MEMBER_HANDLE") return "Somebody on the list can't be added. Take them off and try again.";
  if (code === "NEED_TWO_MEMBERS") return `A frat needs at least ${FRAT_MIN_MEMBERS} people, you included.`;
  if (code === "TOO_MANY_MEMBERS") return `A frat holds ${FRAT_MAX_MEMBERS} at most.`;
  return "That didn't save. Try again.";
}

function Pencilled({ label, busy, onFile }: { label: string; busy: boolean; onFile: (file: File) => void }) {
  return (
    <label className={c.pick}>
      {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Pencil size={12} strokeWidth={2.4} aria-hidden="true" />}
      <input
        type="file"
        accept={PICTURES}
        aria-label={label}
        disabled={busy}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          // The same picture can be picked again.
          e.currentTarget.value = "";
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

function Members({ me, crew, onToggle, onClose }: { me: string | null; crew: readonly Pick[]; onToggle: (who: Pick) => void; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const demo = useDemoMode();
  const keyboard = useKeyboardRoom();
  const words = typed.trim().replace(/^@/, "").toLowerCase();
  const { people: known, loading } = usePeopleSuggestions();
  const { results, searching } = usePeopleSearch(words);
  // Whoever was in it when the drawer opened stands first; a row never moves under a finger.
  const [first] = useState(crew);
  const rows = useMemo(() => {
    const real = (words ? results : known).map((u): Pick => ({ handle: u.username, name: u.displayName ?? u.username, avatarUrl: u.avatarUrl }));
    const cast = demo ? FRAT_POOL.map((u): Pick => ({ handle: u.handle, name: u.displayName, avatarUrl: u.avatarUrl })) : [];
    const seen = new Set<string>();
    return [...(words ? [] : first), ...real, ...cast].filter((u) => {
      const key = u.handle.toLowerCase();
      if (key === me?.toLowerCase() || seen.has(key)) return false;
      seen.add(key);
      return !words || key.includes(words) || u.name.toLowerCase().includes(words);
    });
  }, [words, results, known, demo, first, me]);
  const full = crew.length >= FRAT_MAX_MEMBERS - 1;
  return (
    <TallSheet
      label="Invite members"
      room={keyboard}
      onClose={onClose}
      over={
        <>
          <h2 className={c.head}>Invite members</h2>
          <Find value={typed} onChange={setTyped} />
        </>
      }
    >
      {rows.length === 0 ? (
        (words ? searching : loading) ? (
          <div className={people.wait}>
            <Loader2 size={18} className="animate-spin" aria-label="Loading" />
          </div>
        ) : (
          <EmptyList words={words ? "Nobody by that name" : "Search for somebody to invite"} />
        )
      ) : (
        rows.map((u) => {
          const on = crew.some((m) => m.handle === u.handle);
          return (
            <button key={u.handle} type="button" role="checkbox" aria-checked={on} className={cn(people.row, c.pickRow)} onClick={() => (on || !full ? onToggle(u) : toast(`A frat holds ${FRAT_MAX_MEMBERS} at most.`))}>
              <Avatar src={u.avatarUrl} alt={u.handle} size={46} className="!rounded-[10px]" />
              <span className={people.words}>
                <span className={people.name}>
                  <span className={people.nameWords}>{u.name}</span>
                </span>
                <span className={people.handle}>@{u.handle}</span>
              </span>
              <span className={cn(c.check, on && c.checkOn)} aria-hidden="true">
                {on ? <Check size={16} strokeWidth={3.2} /> : null}
              </span>
            </button>
          );
        })
      )}
    </TallSheet>
  );
}

export function CreateFrat({ me, onClose, onMade }: { me: Reader | null; onClose: () => void; onMade: () => void }) {
  const [drawn] = useState(practiceOn);
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [crew, setCrew] = useState<readonly Pick[]>([]);
  const [inviting, setInviting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [no, setNo] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const image = usePicture(imageUrl, setImageUrl, drawn, GRAPHIC);
  const banner = usePicture(bannerUrl, setBannerUrl, drawn, GRAPHIC);
  const keyboard = useKeyboardRoom();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !inviting && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inviting, onClose]);
  const toggle = useCallback((who: Pick) => {
    setNo(null);
    setCrew((was) => (was.some((m) => m.handle === who.handle) ? was.filter((m) => m.handle !== who.handle) : [...was, who]));
  }, []);

  const named = name.trim().length >= 3;
  const sending = image.sending || banner.sending;
  // Whoever makes it is one of them.
  const many = crew.length + 1;
  const short = FRAT_MIN_MEMBERS - many;
  const ready = named && short <= 0 && !sending;
  const need = no ?? (image.failed || banner.failed ? "That picture didn't save. Pick it again." : short > 0 ? `Invite ${short} more ${short === 1 ? "trader" : "traders"} to create your frat` : !named ? "Name your frat to create it" : null);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setNo(null);
    try {
      if (drawn) {
        await new Promise((r) => window.setTimeout(r, 900));
      } else {
        const res = await fetch("/api/frats", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            tagline: about.trim() || undefined,
            imageUrl: imageUrl ?? undefined,
            bannerUrl: bannerUrl ?? undefined,
            subscriberGated: false,
            payoutsEnabled: false,
            members: crew.map((m) => m.handle),
          }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          setNo(refusal(res.status, body?.error));
          return;
        }
      }
      toast(`${name.trim()} is up`);
      onMade();
    } catch {
      setNo("Couldn't reach Sigma. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <>
      <div className={cn(c.page, inter.variable)} role="dialog" aria-modal="true" aria-label="Create a frat">
        <div className={c.bar}>
          <button type="button" className={c.back} aria-label="Back" onClick={onClose}>
            <ChevronLeft size={26} strokeWidth={2} aria-hidden="true" />
          </button>
          <h1 className={c.title}>Create a frat</h1>
        </div>
        <div className={c.body} style={keyboard > 0 ? { paddingBottom: keyboard + 24 } : undefined}>
          <div className={c.cover}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the phone's own copy until the kept one is in */}
            <span className={c.fill}>{banner.shown ? <img src={banner.shown} alt="" className="h-full w-full object-cover" /> : null}</span>
            <Pencilled label="Change the cover" busy={banner.sending} onFile={banner.take} />
          </div>
          <div className={c.face}>
            <span className={c.tile}>
              {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
              {image.shown ? <img src={image.shown} alt="" className="h-full w-full object-cover" /> : <ImagePlus size={26} strokeWidth={1.8} aria-hidden="true" />}
            </span>
            <Pencilled label="Change the picture" busy={image.sending} onFile={image.take} />
          </div>
          <label className={c.label} htmlFor="frat-name">
            Frat name
          </label>
          <input id="frat-name" className={c.field} type="text" autoComplete="off" placeholder="Name your frat" maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
          <label className={c.label} htmlFor="frat-about">
            A short description
          </label>
          <textarea id="frat-about" className={cn(c.field, c.area)} placeholder="What is your frat about?" maxLength={ABOUT_MAX} value={about} onChange={(e) => setAbout(e.target.value)} />
          <button type="button" className={c.members} aria-haspopup="dialog" onClick={() => setInviting(true)}>
            <Users size={21} strokeWidth={2} aria-hidden="true" />
            Invite members
            <span className={c.many}>{many > FRAT_MIN_MEMBERS ? many : `${many}/${FRAT_MIN_MEMBERS}`}</span>
            <ChevronRight size={20} strokeWidth={2} aria-hidden="true" />
          </button>
          {crew.length > 0 ? (
            <div className={c.crew}>
              {crew.map((m) => (
                <button key={m.handle} type="button" className={c.one} aria-label={`Take @${m.handle} off`} onClick={() => toggle(m)}>
                  <Avatar src={m.avatarUrl} alt={m.handle} size={44} className="!rounded-[10px]" />
                  <span className={c.off} aria-hidden="true">
                    <X size={9} strokeWidth={3.4} />
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className={c.foot}>
          {need ? <p className={cn(c.need, no && c.no)}>{need}</p> : null}
          <SlideToConfirm label={busy ? "Creating…" : "Slide to create"} side="buy" ready={ready} busy={busy} onConfirm={() => void create()} />
        </div>
      </div>
      {inviting ? <Members me={me?.username ?? null} crew={crew} onToggle={toggle} onClose={() => setInviting(false)} /> : null}
      <ScrollLock />
    </>,
    document.body
  );
}

"use client";

// Page four's plans. Founder, 2026-12-25:
//
//   Matrix, $18 a month. "Users can have their own personal subscriptions that's
//     something that would fall under the 18$ subscription category. So I guess
//     we can bring that back and they can have the green checkmark with that."
//   MAXX AI, $49 a month. "There is no other subscription now other than 49$
//     maxx ai and the abilities that come with that and the 20$ a month per
//     extra (after 3) delta badges. They would still need that spot to manage
//     their subscription and who receives a delta badge."
//   Delta badges, greyed out "unless they have the maxx ai access".
//
// They stand on the page in that order, and whichever an account has is managed
// here. The Matrix drawer pays, and is in its own file (Matrix.tsx).
//
// ⚠️ MAXX AI has no checkout yet (docs/maxx-ai-one-subscription.md), so no
// account holds it and no badge can be given under it: the plan and its team are
// drawn under the Demo switch alone, where a save sends nothing. Everybody else
// gets the way to it, the offer the homepage's orb opens
// (feed/home/MaxSubscribeDrawer.tsx).

import { useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { DeltaGlyph } from "@/components/org/BadgeIcon";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { EmptyList } from "@/components/token/phone/TabParts";
import { Avatar } from "@/components/ui/Avatar";
import { MAXX_DELTA, MAXX_USD } from "@/lib/maxx-plan";
import { priceUsd } from "@/lib/pricing";
import { dayShort, localDay } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { ActsFoot, Foot, Lead, Pane, Pips, useAdding, type Back, type Said, type Slide } from "./DrawerParts";
import { ASK_HANDLE, PersonSearch, PersonSheet, type Picked } from "./PersonSheet";
import { SheetRow } from "./parts";
import c from "./controls.module.css";
import s from "./rewards.module.css";

const { free: FREE, eachUsd: EACH } = MAXX_DELTA;
export const MATRIX_PRICE = `$${priceUsd("membershipMonthly", "web")} a month`;

/** How long a sample's save takes to come back. It sends nothing. */
export const SAMPLE_MS = 900;

/** "Jan 14": a month is paid at a time, so the year goes without saying. */
export const planDay = (iso: string) => dayShort(localDay(Date.parse(iso), new Date(iso).getTimezoneOffset()));

/** The badges past the free ones, and the plan with them. */
export const extraBadges = (given: number) => Math.max(0, given - FREE);
export const maxxUsd = (given: number) => MAXX_USD + extraBadges(given) * EACH;

/** What Matrix opens, for an account without it. */
export function WithMatrix({ figure, words, onGet }: { figure: string; words: string; onGet: () => void }) {
  return (
    <>
      <Lead name="With Matrix" figure={figure}>
        <p className={c.sub}>{words}</p>
      </Lead>
      <button type="button" className={cn(s.go, "mt-2")} aria-haspopup="dialog" onClick={onGet}>
        Get Matrix · {MATRIX_PRICE}
      </button>
    </>
  );
}

/* ── the plan an account has ── */

export interface HeldPlan {
  usd: number;
  /** The day it is paid to. */
  until: string;
  /** A card renews by itself; a balance never does. */
  card: boolean;
  ends: boolean;
  late?: boolean;
}

/** What it costs, until when, and the way out of it: a button that brings out
 *  the slide, as the X of a waiting order does. */
export function YourPlan({
  plan,
  sub,
  cancel,
  renew = null,
  said = null,
  children,
}: {
  plan: HeldPlan;
  sub?: string;
  /** False when it could not. */
  cancel: () => Promise<boolean>;
  renew?: Slide | null;
  said?: Said | null;
  children?: ReactNode;
}) {
  const [state, setState] = useState<"asked" | "busy" | "done" | "failed">("asked");
  const ends = plan.ends || state === "done";
  // The server's own rule (api/subscriptions/[id]/cancel): what is paid for is
  // kept to its end, and one that is overdue has nothing left to keep.
  const keeps = !plan.late && Date.parse(plan.until) > Date.now();
  const busy = state === "busy";
  const go = async () => {
    setState("busy");
    setState((await cancel()) ? "done" : "failed");
  };
  const mine: Said | null =
    state === "failed"
      ? { kind: "err", text: "Couldn't cancel it. Try again" }
      : state === "done"
        ? { kind: "ok", text: keeps ? `Cancelled. It runs until ${planDay(plan.until)}` : "Cancelled" }
        : null;
  return (
    <>
      <Lead name="Your plan" figure={`$${plan.usd}`} of="/month" note={plan.late && !ends ? <span className={c.warn}>Payment overdue</span> : null}>
        {sub ? <p className={c.sub}>{sub}</p> : null}
      </Lead>
      <div className={c.panes}>
        <Pane name={ends ? "Ends" : plan.card ? "Renews" : "Paid until"} figure={planDay(plan.until)} />
        <Pane name="Paid with" figure={plan.card ? "Card" : "Balance"} />
      </div>
      {children}
      <ActsFoot
        acts={ends ? [] : [{ name: "Cancel plan", slide: { id: "cancel", tone: "rose", label: busy ? "Cancelling…" : "Slide to cancel", ready: !busy, busy, go: () => void go() } }]}
        slide={ends ? null : renew}
        said={mine ?? said}
        sent={state === "done"}
      />
    </>
  );
}

/** MAXX AI, for the sample that has it. */
export function MaxxDrawer({
  given,
  until,
  ends,
  onTeam,
  onEnds,
  onClose,
}: {
  /** Delta badges given. */
  given: number;
  until: string;
  ends: boolean;
  onTeam: () => void;
  onEnds: () => void;
  onClose: () => void;
}) {
  const extra = extraBadges(given);
  return (
    <ChartSheet title="MAXX AI" onClose={onClose} wide>
      <YourPlan
        plan={{ usd: maxxUsd(given), until, card: true, ends }}
        sub={extra > 0 ? `$${MAXX_USD} plan · ${extra} extra ${extra === 1 ? "badge" : "badges"} at $${EACH}` : `${FREE} Delta badges included`}
        cancel={() =>
          new Promise((done) =>
            window.setTimeout(() => {
              onEnds();
              done(true);
            }, SAMPLE_MS)
          )
        }
      >
        <SheetRow mark={<DeltaGlyph size={20} title="Delta badge" />} name="Delta badges" under={`${given} given`} onClick={onTeam} />
      </YourPlan>
    </ChartSheet>
  );
}

/* ── who has a Delta badge ── */

export interface Teammate {
  username: string;
  avatarUrl: string | null;
}

interface Mate extends Teammate {
  /** Has a badge now. */
  has: boolean;
  /** Has one once this is saved. */
  keeps: boolean;
}

const nobodysWallet = () => false;

function Team({ people, onSaved, back }: { people: readonly Teammate[]; onSaved: (now: readonly Teammate[]) => void; back: Back }) {
  const [team, setTeam] = useState<readonly Mate[]>(() => people.map((p) => ({ ...p, has: true, keeps: true })));
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [adding, setAdding] = useAdding(back);

  const given = team.filter((m) => m.keeps);
  const paid = extraBadges(given.length);
  const more = paid - extraBadges(team.filter((m) => m.has).length);
  const added = team.filter((m) => m.keeps && !m.has).length;
  const removed = team.filter((m) => m.has && !m.keeps).length;

  const change = (next: readonly Mate[]) => {
    setTeam(next);
    setSaid(null);
  };
  const set = (username: string, keeps: boolean) =>
    // One that was never saved leaves no trace.
    change(team.filter((m) => m.username !== username || m.has || keeps).map((m) => (m.username === username ? { ...m, keeps } : m)));
  const add = (p: Picked) => {
    if ("wallet" in p) return;
    if (team.some((m) => m.username === p.username)) set(p.username, true);
    else change([...team, { username: p.username, avatarUrl: p.avatarUrl, has: false, keeps: true }]);
  };
  const save = () => {
    setSaving(true);
    window.setTimeout(() => {
      setTeam(given.map((m) => ({ ...m, has: true })));
      setSaving(false);
      setSaid({ kind: "ok", text: "Saved" });
      onSaved(given.map(({ username, avatarUrl }) => ({ username, avatarUrl })));
    }, SAMPLE_MS);
  };

  const what = removed === 0 ? `add ${added}` : added === 0 ? `remove ${removed}` : `save ${added + removed}${more > 0 ? "" : " changes"}`;
  const slide: Slide | null =
    added + removed === 0
      ? null
      : { id: "save", label: saving ? "Saving…" : `Slide to ${what}${more > 0 ? ` for $${more * EACH}/mo` : ""}`, ready: !saving, busy: saving, go: save };

  return (
    <>
      <Lead name="Badges given" figure={given.length}>
        <Pips n={given.length} of={Math.max(FREE, given.length)} met={false} />
        <p className={c.sub}>{paid > 0 ? `${FREE} free · ${paid} at $${EACH} a month` : given.length < FREE ? `${FREE - given.length} more free, then $${EACH} a month each` : `${FREE} free, then $${EACH} a month each`}</p>
      </Lead>
      <PersonSearch ready={!saving} ask={ASK_HANDLE} onOpen={() => setAdding(true)} />
      <div className={c.listHead}>
        <h3 className={c.listTitle}>
          Team<span>{given.length > 0 ? given.length : ""}</span>
        </h3>
      </div>
      {team.length === 0 ? (
        <EmptyList words="Nobody has one yet" />
      ) : (
        <div className={c.people}>
          {team.map((m) => (
            <div key={m.username} className={cn(c.person, !m.keeps && c.out)}>
              <Avatar src={m.avatarUrl} alt={m.username} size={42} />
              <span className={c.personWords}>
                <span className={cn(c.personName, "block")}>@{m.username}</span>
                <span className={c.personUnder}>
                  {m.has === m.keeps ? null : <i className={c.unsaved} aria-hidden="true" />}
                  <span className="truncate">{[m.keeps ? (given.indexOf(m) < FREE ? "Free" : `$${EACH} a month`) : "Badge comes off", m.has === m.keeps ? null : "not saved"].filter(Boolean).join(" · ")}</span>
                </span>
              </span>
              {m.keeps ? (
                <>
                  <DeltaGlyph size={18} title="Delta badge" />
                  <button type="button" className={cn(c.icon, "ml-3")} aria-label={`Remove @${m.username}`} disabled={saving} onClick={() => set(m.username, false)}>
                    <X size={17} strokeWidth={2.4} aria-hidden="true" />
                  </button>
                </>
              ) : (
                <button type="button" className={c.word} disabled={saving} onClick={() => set(m.username, true)}>
                  Undo
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <Foot said={said} slide={slide} over={team.length > 0} />
      {adding ? (
        <PersonSheet
          title="Give a Delta badge"
          ask={ASK_HANDLE}
          isWallet={nobodysWallet}
          isOn={(p) => "username" in p && given.some((m) => m.username === p.username)}
          busy={false}
          onPick={add}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </>
  );
}

export function DeltaDrawer({
  team,
  onSaved,
  onClose,
}: {
  /** The sample's, under the Demo switch. */
  team: readonly Teammate[];
  onSaved: (now: readonly Teammate[]) => void;
  onClose: () => void;
}) {
  const back = useRef<(() => boolean) | null>(null);
  return (
    <ChartSheet title="Delta badges" onClose={() => (back.current?.() ? undefined : onClose())} wide>
      <Team people={team} onSaved={onSaved} back={back} />
    </ChartSheet>
  );
}

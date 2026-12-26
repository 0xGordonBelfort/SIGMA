"use client";

// Page four's plan: the team's Delta badges, and an older plan for as long as an
// account pays for one. MAXX AI itself is the offer the homepage's orb opens
// (feed/home/MaxSubscribeDrawer.tsx).
//
// Founder, 2026-12-25: "we simplified the subscription and badge tiers to 1) …
// a month MAXX AI subscription and then the ability to get affiliate delta
// badges at 20$ a team member first 3 are free", at $49. So the older tiers are
// sold nowhere here; one that is being paid is shown to whoever pays it.
//
// ⚠️ MAXX AI has no checkout yet (docs/maxx-ai-one-subscription.md), so no
// account holds it and no badge can be given under it: a team is drawn under the
// Demo switch alone, where a save sends nothing. Everybody else gets the way to
// the plan.

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { X } from "lucide-react";
import { DeltaGlyph } from "@/components/org/BadgeIcon";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { EmptyList } from "@/components/token/phone/TabParts";
import { Avatar } from "@/components/ui/Avatar";
import type { MembershipSummary } from "@/components/wallet/PanelMembershipTab";
import { MAXX_DELTA, MAXX_PRICE } from "@/lib/maxx-plan";
import { dayShort, localDay } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { Foot, Lead, Pane, Pips, useAdding, type Back, type Said, type Slide } from "./DrawerParts";
import { ASK_HANDLE, PersonSearch, PersonSheet, type Picked } from "./PersonSheet";
import { SheetRow } from "./parts";
import c from "./controls.module.css";
import s from "./rewards.module.css";

const { free: FREE, eachUsd: EACH } = MAXX_DELTA;
export const DELTA_WORDS = `${FREE} free, then $${EACH} each`;

/** How long a sample's save takes to come back. It sends nothing. */
export const SAMPLE_MS = 900;

/** What the plan opens, for an account without it. */
export function WithMaxx({ figure, words, onOffer }: { figure: string; words: string; onOffer: () => void }) {
  return (
    <>
      <Lead name="With MAXX AI" figure={figure}>
        <p className={c.sub}>{words}</p>
      </Lead>
      <button type="button" className={cn(s.go, "mt-2")} aria-haspopup="dialog" onClick={onOffer}>
        Get MAXX AI · {MAXX_PRICE}
      </button>
    </>
  );
}

interface Mate {
  username: string;
  avatarUrl: string | null;
  /** Has a badge now. */
  has: boolean;
  /** Has one once this is saved. */
  keeps: boolean;
}

const nobodysWallet = () => false;

function Team({ people, back }: { people: readonly Pick<Mate, "username" | "avatarUrl">[]; back: Back }) {
  const [team, setTeam] = useState<readonly Mate[]>(() => people.map((p) => ({ ...p, has: true, keeps: true })));
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [adding, setAdding] = useAdding(back);

  const given = team.filter((m) => m.keeps);
  const paid = Math.max(0, given.length - FREE);
  const more = paid - Math.max(0, team.filter((m) => m.has).length - FREE);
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
      setTeam((now) => now.filter((m) => m.keeps).map((m) => ({ ...m, has: true })));
      setSaving(false);
      setSaid({ kind: "ok", text: "Saved" });
    }, SAMPLE_MS);
  };

  const what = removed === 0 ? `add ${added}` : added === 0 ? `remove ${removed}` : `save ${added + removed}${more > 0 ? "" : " changes"}`;
  const slide: Slide | null =
    added + removed === 0
      ? null
      : { id: "save", label: saving ? "Saving…" : `Slide to ${what}${more > 0 ? ` for $${more * EACH}` : ""}`, ready: !saving, busy: saving, go: save };

  return (
    <>
      <Lead name="Badges given" figure={given.length}>
        <Pips n={given.length} of={Math.max(FREE, given.length)} met={false} />
        <p className={c.sub}>{paid > 0 ? `${FREE} free · ${paid} at $${EACH}` : given.length < FREE ? `${FREE - given.length} more free, then $${EACH} each` : DELTA_WORDS}</p>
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
                  <span className="truncate">{[m.keeps ? (given.indexOf(m) < FREE ? "Free" : `$${EACH}`) : "Badge comes off", m.has === m.keeps ? null : "not saved"].filter(Boolean).join(" · ")}</span>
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
  from,
  onOffer,
  onClose,
}: {
  /** The sample's, under the Demo switch. */
  team: readonly Pick<Mate, "username" | "avatarUrl">[] | null;
  /** The team whose badge the reader wears. */
  from: string | null;
  onOffer: () => void;
  onClose: () => void;
}) {
  const back = useRef<(() => boolean) | null>(null);
  return (
    <ChartSheet title="Delta badges" onClose={() => (back.current?.() ? undefined : onClose())} wide>
      {team ? <Team people={team} back={back} /> : <WithMaxx figure={`${FREE} free`} words={`Then $${EACH} for each teammate`} onOffer={onOffer} />}
      {from ? <SheetRow mark={<DeltaGlyph size={20} title="Delta badge" />} name="You wear one" under={`From ${from}`} right={<></>} /> : null}
    </ChartSheet>
  );
}

/* ── a plan of before, while it is still being paid ── */

type Matrix = NonNullable<MembershipSummary["matrix"]>;
type Org = NonNullable<MembershipSummary["goldOrg"]>;

const byCard = (plan: Matrix | Org) => plan.method === "STRIPE" || plan.method === "stripe";

/** "Jan 14": a month is paid at a time, so the year goes without saying. */
const day = (iso: string) => dayShort(localDay(Date.parse(iso), new Date().getTimezoneOffset()));

/** Until when, and how it is paid. A card renews by itself; USDC never does. */
function Paid({ plan, ends }: { plan: Matrix | Org; ends: boolean }) {
  const card = byCard(plan);
  return (
    <div className={c.panes}>
      <Pane name={ends ? "Ends" : card ? "Renews" : "Paid until"} figure={plan.currentPeriodEnd ? day(plan.currentPeriodEnd) : "—"} />
      <Pane name="Paid with" figure={card ? "Card" : "USDC"} />
    </div>
  );
}

const late = <span className={c.warn}>Payment overdue</span>;

export function MatrixDrawer({ plan, onChanged, onClose }: { plan: Matrix; onChanged: () => void; onClose: () => void }) {
  const router = useRouter();
  const [state, setState] = useState<"asked" | "busy" | "done" | "failed">("asked");
  const ends = plan.cancelPending || state === "done";
  // The server's own rule (api/subscriptions/[id]/cancel): what is paid for is
  // kept to its end, and one that is overdue has nothing left to keep.
  const keeps = plan.status === "ACTIVE" && Date.parse(plan.currentPeriodEnd) > Date.now();
  const cancel = async () => {
    setState("busy");
    const ok = await fetch(`/api/subscriptions/${plan.id}/cancel`, { method: "POST" }).then(
      (r) => r.ok,
      () => false
    );
    setState(ok ? "done" : "failed");
    if (ok) onChanged();
  };
  const said: Said | null =
    state === "failed" ? { kind: "err", text: "Couldn't cancel it. Try again" } : state === "done" ? { kind: "ok", text: keeps ? `Cancelled. It runs until ${day(plan.currentPeriodEnd)}` : "Cancelled" } : null;
  return (
    <ChartSheet title="Matrix" onClose={onClose} wide>
      <Lead name="Your plan" figure={`$${plan.priceUsd}`} of="/month" note={plan.status === "GRACE_PERIOD" && !ends ? late : null} />
      <Paid plan={plan} ends={ends} />
      {plan.renewalDue && !ends ? (
        <button type="button" className={cn(s.go, "mt-0")} onClick={() => router.push("/renew")}>
          Renew
        </button>
      ) : null}
      <Foot said={said} slide={ends ? null : { id: "cancel", tone: "rose", label: state === "busy" ? "Cancelling…" : "Slide to cancel", ready: state !== "busy", busy: state === "busy", go: () => void cancel() }} />
    </ChartSheet>
  );
}

export function OrgDrawer({ plan, onClose }: { plan: Org; onClose: () => void }) {
  const router = useRouter();
  return (
    <ChartSheet title={plan.name} onClose={onClose} wide>
      <Lead name={`Your plan · ${plan.seats} ${plan.seats === 1 ? "teammate" : "teammates"}`} figure={`$${plan.monthlyUsd}`} of="/month" note={plan.status === "PAST_DUE" ? late : null} />
      <Paid plan={plan} ends={false} />
      <button type="button" className={cn(s.go, "mt-0")} onClick={() => router.push(`/orgs/${plan.slug}/dashboard`)}>
        {plan.renewalDue ? "Renew" : "Manage your team"}
      </button>
    </ChartSheet>
  );
}

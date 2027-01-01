"use client";

// Settings on the phone: who it is, and a few groups of plain rows, each with how it stands now. A
// row opens its page, or the one drawer that holds what the desktop's card for it does, over the
// same hooks (app/(app)/settings).

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BadgeCheck, Ban, Bell, Blocks, Building2, ChevronRight, KeyRound, LogOut, Mail, Radio, Shield, Trash2, UserPlus, Wallet } from "lucide-react";
import type { OwnedOrg } from "@/app/(app)/settings/SubscriptionsPanel";
import { useBlocks } from "@/app/(app)/settings/useBlocks";
import { useNotifSettings, type NotifPrefs, type ReminderRow } from "@/app/(app)/settings/useNotifSettings";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useIdleWarm, warmableLazy } from "@/components/dock/warmableLazy";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";
import { BadgeRow, DeltaGlyph, type UserBadge } from "@/components/org/BadgeIcon";
import { useOwnWorth } from "@/components/profile/phone/useOwnWorth";
import type { Teammate } from "@/components/rewards/phone/Plans";
import { practiceOn } from "@/components/token/phone/practice";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import { BlackCheck } from "@/components/verification/BlackCheck";
import { parseState } from "@/lib/connected-apps/client";
import { APP_LABEL, CONNECTED_APPS_URL } from "@/lib/connected-apps/providers";
import { money } from "@/lib/rewards/types";
import { cn } from "@/lib/utils";
import { Blocked } from "./Blocked";
import { Email } from "./Email";
import { DeleteAccount, LogOut as LogOutDrawer } from "./Leave";
import { Notifications } from "./Notifications";
import { Orgs } from "./Orgs";
import { Password } from "./Password";
import { PlanDrawers, usePlan, type PlanDoor } from "./Plan";
import { pretend } from "./pretend";
import { Group, Over, Row, SettingsFrame } from "./SettingsFrame";
import { Stream } from "./Stream";
import { alertsWords, cleaned, howMany, oneOrMany, openedBy, type EmailLanding } from "./settings";
import s from "./settings.module.css";

const Apps = warmableLazy(
  () => import("@/components/profile/phone/ConnectApps"),
  (m) => m.ConnectApps
);

const PLAN_DOORS = ["plan", "matrix", "maxx", "offer", "delta"] as const satisfies readonly PlanDoor[];
type Door = PlanDoor | "orgs" | "apps" | "alerts" | "blocked" | "stream" | "email" | "password" | "out" | "delete";
const planDoor = (door: Door | null): PlanDoor | null => PLAN_DOORS.find((d) => d === door) ?? null;

interface SettingsHomeProps {
  me: { id: string; username: string; displayName: string | null; avatarUrl: string | null; badges: UserBadge[] };
  email: string;
  /** The X account linked to them. */
  xHandle: string | null;
  prefs: NotifPrefs;
  reminders: ReminderRow[];
  orgs: OwnedOrg[];
  /** Under the Demo switch alone: who has a Delta badge of theirs, and what they are worth. */
  team: readonly Teammate[] | null;
  worthUsd: number | null;
}

/** The apps that are connected, by name. Null while it is not known. */
function linked(answer: unknown): string[] | null {
  const state = parseState(answer);
  if (!state) return null;
  const on = { x: state.x.connected, grok: state.keys.grok.connected, claude: state.keys.claude.connected };
  return (["x", "grok", "claude"] as const).filter((app) => on[app]).map((app) => APP_LABEL[app]);
}

export function SettingsHome({ me, email, xHandle, prefs, reminders, orgs, team, worthUsd }: SettingsHomeProps) {
  const [drawn] = useState(practiceOn);
  const ask = drawn ? pretend() : fetch;
  const demo = useDemoMode();
  const [door, setDoor] = useState<Door | null>(null);
  const plan = usePlan(team);
  const alerts = useNotifSettings(prefs, reminders, ask);
  const blocked = useBlocks(ask);
  const worth = useOwnWorth();
  const apps = useRead<unknown>(drawn ? null : CONNECTED_APPS_URL);
  useIdleWarm([Apps.warm]);

  // What the page was opened with: a card's checkout, a link in a mail, a profile's bell.
  const [paid, setPaid] = useState(false);
  const [cannot, setCannot] = useState(false);
  const [landed, setLanded] = useState<EmailLanding | null>(null);
  useEffect(() => {
    const asked = openedBy(window.location.search, window.location.hash);
    if (!asked) return;
    // Said once: a reload of the page is not another payment.
    window.history.replaceState(null, "", cleaned(window.location.href));
    if (asked.drawer === "matrix") setPaid(asked.paid);
    if (asked.drawer === "plan") setCannot(asked.cannot);
    if (asked.drawer === "email") setLanded(asked.landed);
    setDoor(asked.drawer);
  }, []);
  const close = useCallback(() => {
    setDoor(null);
    setCannot(false);
    setLanded(null);
  }, []);
  // What is connected is what that drawer changes.
  const { reload: readApps } = apps;
  const closeApps = useCallback(() => {
    close();
    readApps();
  }, [close, readApps]);

  const on = linked(apps.data);
  const worthNow = worthUsd ?? worth.totalUsd;
  return (
    <SettingsFrame title="Settings" from={`/profile/${me.username}`}>
      <div className={s.part}>
        <div className={s.group}>
          <Link href={`/profile/${me.username}`} className={cn(s.row, s.person)}>
            <Avatar src={me.avatarUrl} alt={me.username} size={54} className="!rounded-[13px]" />
            <span className={s.who}>
              <span className={s.whoName}>
                <span className={s.whoWords}>{me.displayName ?? `@${me.username}`}</span>
                <BadgeRow badges={me.badges} size={18} />
              </span>
              <span className={s.whoHandle}>@{me.username}</span>
            </span>
            <ChevronRight className={s.chevron} size={18} aria-hidden="true" />
          </Link>
        </div>
      </div>

      <Group>
        <Row
          mark={plan.matrix ? <HollowCheckSeal size={21} strokeWidth={2.2} className="text-[#4ade80]" /> : plan.team ? <BlackCheck size={22} title="" /> : <BadgeCheck size={21} />}
          name="Plan"
          value={plan.matrix ? "Matrix" : plan.team ? "MAXX AI" : plan.read ? "None" : null}
          onClick={() => setDoor("plan")}
        />
        {plan.team ? <Row mark={<DeltaGlyph size={19} title="" />} name="Delta badges" value={howMany(plan.team.length)} onClick={() => setDoor("delta")} /> : null}
        {orgs.length > 0 ? <Row mark={<Building2 size={20} />} name={orgs.length === 1 ? "Organization" : "Organizations"} value={oneOrMany(orgs.map((o) => o.name))} onClick={() => setDoor("orgs")} /> : null}
      </Group>
      <Group>
        <Row mark={<Wallet size={20} />} name="Wallet" value={worthNow === null ? null : money(worthNow)} href="/settings/wallet" />
        <Row mark={<Blocks size={20} />} name="Connected apps" value={on ? oneOrMany(on) : null} onClick={() => setDoor("apps")} />
        <Row mark={<UserPlus size={20} />} name="Referrals" href="/referrals" />
      </Group>
      <Group>
        <Row mark={<Bell size={20} />} name="Notifications" value={alertsWords(alerts.prefs)} onClick={() => setDoor("alerts")} />
        <Row mark={<Shield size={20} />} name="Privacy" href="/settings/privacy" />
        <Row mark={<Ban size={20} />} name="Blocked accounts" value={howMany(blocked.blocks?.length ?? null)} onClick={() => setDoor("blocked")} />
        {demo ? <Row mark={<Radio size={20} />} name="Stream setup" onClick={() => setDoor("stream")} /> : null}
      </Group>
      <Group>
        <Row mark={<Mail size={20} />} name="Email" value={email} onClick={() => setDoor("email")} />
        <Row mark={<KeyRound size={20} />} name="Password and devices" onClick={() => setDoor("password")} />
      </Group>
      <Group>
        <Row mark={<LogOut size={20} />} name="Log out" onClick={() => setDoor("out")} />
        <Row mark={<Trash2 size={20} />} name="Delete account" red onClick={() => setDoor("delete")} />
      </Group>

      <PlanDrawers plan={plan} open={planDoor(door)} paid={paid} cannot={cannot} go={setDoor} onClose={close} />
      {door === "orgs" ? <Orgs orgs={orgs} onClose={close} /> : null}
      {door === "apps" ? (
        <Over>
          <Apps.Component username={me.username} xHandle={xHandle} back={null} onClose={closeApps} />
        </Over>
      ) : null}
      {door === "alerts" ? <Notifications alerts={alerts} onClose={close} /> : null}
      {door === "blocked" ? <Blocked blocked={blocked} onClose={close} /> : null}
      {door === "stream" && demo ? <Stream userId={me.id} onClose={close} /> : null}
      {door === "email" ? <Email email={email} landed={landed} onClose={close} /> : null}
      {door === "password" ? <Password onClose={close} /> : null}
      {door === "out" ? <LogOutDrawer username={me.username} onClose={close} /> : null}
      {door === "delete" ? <DeleteAccount username={me.username} onClose={close} /> : null}
    </SettingsFrame>
  );
}

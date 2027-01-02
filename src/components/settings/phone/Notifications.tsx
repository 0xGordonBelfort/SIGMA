"use client";

// Which alerts the reader gets, and whose posts ring for them. A switch saves at once, as the
// desktop's does.

import { useState } from "react";
import { FilterSwitch } from "@/components/filters/primitives/FilterSwitch";
import { Foot } from "@/components/rewards/phone/DrawerParts";
import c from "@/components/rewards/phone/controls.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import type { useNotifSettings } from "@/app/(app)/settings/useNotifSettings";
import { Over } from "./SettingsFrame";
import { ALERTS } from "./settings";
import s from "./settings.module.css";

/** One switch a person, as the bell on their profile is (profile/phone/VisitorMore): what it was is
 *  what it is turned back on to. */
const ON = { POSTS: "Posts", POSTS_AND_REPLIES: "Posts and replies" } as const;

export function Notifications({ alerts, onClose }: { alerts: ReturnType<typeof useNotifSettings>; onClose: () => void }) {
  const { prefs, reminders, failed, togglePref, setReminder } = alerts;
  // One that is turned off keeps its place until the drawer closes: a slip can be put right.
  const [people] = useState(() => reminders.flatMap((r) => (r.notifyOn === "NONE" ? [] : [{ ...r, notifyOn: r.notifyOn }])));
  return (
    <Over>
      <ChartSheet title="Notifications" onClose={onClose} wide>
        <div className={s.list}>
          {ALERTS.map(([key, name]) => (
            <label key={key} className={s.pick} htmlFor={key}>
              <span className={s.pickName}>{name}</span>
              <FilterSwitch id={key} checked={prefs[key]} onChange={() => void togglePref(key)} ariaLabel={name} box="h-11 w-12" />
            </label>
          ))}
        </div>
        {people.length > 0 ? (
          <div>
            <div className={c.listHead}>
              <h3 className={c.listTitle}>Reminders</h3>
            </div>
            <div className={cn(s.list, "mt-2")}>
              {people.map((p) => {
                const id = `ring-${p.username}`;
                const now = reminders.find((r) => r.username === p.username)?.notifyOn ?? "NONE";
                return (
                  <label key={p.id} className={cn(s.pick, s.pickTall)} htmlFor={id}>
                    <Avatar src={p.avatarUrl} alt={p.username} size={38} className="!rounded-[9px]" />
                    <span className={s.pickWords}>
                      <span className={s.pickName}>{p.displayName ?? `@${p.username}`}</span>
                      <span className={s.pickUnder}>{ON[p.notifyOn]}</span>
                    </span>
                    <FilterSwitch id={id} checked={now !== "NONE"} onChange={(on) => void setReminder(p.username, on ? p.notifyOn : "NONE")} ariaLabel={`Posts from @${p.username}`} box="h-11 w-12" />
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}
        <Foot said={failed ? { kind: "err", text: "Couldn't save that. Try again" } : null} slide={null} />
      </ChartSheet>
    </Over>
  );
}

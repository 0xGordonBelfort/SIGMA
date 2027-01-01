"use client";

// The organizations the reader owns: what each costs, until when, who is on its team, and the way to
// its own dashboard, where the rest is done.

import Link from "next/link";
import { Building2, ChevronRight } from "lucide-react";
import type { OwnedOrg } from "@/app/(app)/settings/SubscriptionsPanel";
import { Pane } from "@/components/rewards/phone/DrawerParts";
import c from "@/components/rewards/phone/controls.module.css";
import { planDay } from "@/components/rewards/phone/Plans";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { Avatar } from "@/components/ui/Avatar";
import { priceUsd } from "@/lib/pricing";
import { usePlatform } from "@/lib/usePlatform";
import { cn } from "@/lib/utils";
import { Over } from "./SettingsFrame";
import { howMany, orgStatus } from "./settings";
import s from "./settings.module.css";

export function Orgs({ orgs, onClose }: { orgs: readonly OwnedOrg[]; onClose: () => void }) {
  const platform = usePlatform();
  return (
    <Over>
      <ChartSheet title={orgs.length === 1 ? "Organization" : "Organizations"} onClose={onClose} wide>
        {orgs.map((org) => {
          const seats = org.members.length;
          const { words, late, day } = orgStatus(org.status);
          return (
            <section key={org.id} className={s.org}>
              <Link href={`/orgs/${org.slug}`} className={s.orgTop}>
                {org.badgeUrl ? (
                  <Avatar src={org.badgeUrl} alt={org.name} size={46} className="!rounded-[11px]" />
                ) : (
                  <span className={s.orgBlank} aria-hidden="true">
                    <Building2 size={21} strokeWidth={2} />
                  </span>
                )}
                <span className={s.pickWords}>
                  <span className={cn(s.pickName, "block truncate")}>{org.name}</span>
                  <span className={s.pickUnder}>
                    <span className={late ? c.warn : undefined}>{words}</span> · ${priceUsd("orgBaseMonthly", platform) + priceUsd("orgPerSeatMonthly", platform) * seats} a month
                  </span>
                </span>
                <ChevronRight className={s.chevron} size={18} aria-hidden="true" />
              </Link>
              <div className={cn(c.panes, !org.currentPeriodEndIso && s.onePane)}>
                {org.currentPeriodEndIso ? <Pane name={day} figure={planDay(org.currentPeriodEndIso)} /> : null}
                <Pane name="Team members" figure={howMany(seats)} />
              </div>
              <Link href={`/orgs/${org.slug}/dashboard`} className={cn(c.quiet, s.go)}>
                Manage
              </Link>
            </section>
          );
        })}
      </ChartSheet>
    </Over>
  );
}

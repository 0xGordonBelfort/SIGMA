"use client";

// LaunchpadLogo: a launchpad company's own logo, beside its name in the phone's
// Filters. Founder, 2026-12-24: "In that filter if they are filtering by
// launchpad make sure every launchpad company has their logo next to their
// name. Looks more professional."
//
// Which logo is whose is homeFilters' LAUNCHPAD_LOGO. Each is shown as the
// company draws it, with no plate, no border and no circle round it. A logo
// that will not load gives way to the mark the desktop filter has for that
// launchpad, never to an empty space.

import { useState } from "react";
import { ArrowLeftRight, HelpCircle } from "lucide-react";
import { ProtocolTile } from "@/components/filters/primitives/FilterChip";
import { ProtocolGlyph, hasProtocolGlyph } from "@/components/filters/primitives/ProtocolGlyph";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { PROTOCOL_BY_KEY, type ProtocolKey } from "@/lib/filters/fields";
import { LAUNCHPAD_LOGO, NOT_A_LAUNCHPAD } from "./homeFilters";
import s from "./filtersSheet.module.css";

/** Asked for as the sheet opens, so the list opens with its logos in it. */
export function warmLaunchpadLogos(): void {
  for (const logo of Object.values(LAUNCHPAD_LOGO)) {
    if (logo.startsWith("https://")) new Image().src = logo;
  }
}

export function LaunchpadLogo({ launchpad, size }: { launchpad: ProtocolKey; size: number }) {
  const [lost, setLost] = useState(false);
  const logo = LAUNCHPAD_LOGO[launchpad];
  return (
    <span className={s.logo} style={{ width: size, height: size }} aria-hidden="true">
      {logo === "sigma" ? (
        <SigmaMark size={size} />
      ) : logo?.startsWith("https://") && !lost ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" onError={() => setLost(true)} />
      ) : NOT_A_LAUNCHPAD.includes(launchpad) ? (
        launchpad === "otherDex" ? (
          <ArrowLeftRight className={s.noLogo} size={size - 4} strokeWidth={2} />
        ) : (
          <HelpCircle className={s.noLogo} size={size - 4} strokeWidth={2} />
        )
      ) : hasProtocolGlyph(launchpad) ? (
        <ProtocolGlyph protocol={launchpad} size={size} />
      ) : (
        <ProtocolTile color={PROTOCOL_BY_KEY[launchpad].color} label={PROTOCOL_BY_KEY[launchpad].label} />
      )}
    </span>
  );
}

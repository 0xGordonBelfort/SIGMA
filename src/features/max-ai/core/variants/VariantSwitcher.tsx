"use client";
// Corner switcher for design review. Mount it once per page.
import { useEffect, useState } from "react";
import { cn } from "../../host";
import { MICRO, PILL_OFF, PILL_ON, PILL_TRACK } from "../../tokens";
import { VARIANTS, setVariant, switcherVisible, useVariant } from "./useVariant";

export function VariantSwitcher() {
  const variant = useVariant();
  const [show, setShow] = useState(false);
  useEffect(() => setShow(switcherVisible()), []);
  if (!show) return null;
  const active = VARIANTS.find((v) => v.id === variant);
  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-1">
      <span className="rounded-md bg-[#0e100e]/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#8b938b]">
        {active?.name} · {active?.note}
      </span>
      <div
        role="group"
        aria-label="Pre-trade card design variant"
        className={cn(PILL_TRACK, "shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)]")}
      >
        <span className={cn(MICRO, "px-1.5")}>Variant</span>
        {VARIANTS.map((v) => (
          <button
            key={v.id}
            type="button"
            title={`${v.name} — ${v.note}`}
            aria-pressed={v.id === variant}
            onClick={() => setVariant(v.id)}
            className={cn(
              "h-7 w-7 rounded-lg text-[12px] font-extrabold tabular-nums transition-colors",
              v.id === variant ? PILL_ON : PILL_OFF
            )}
          >
            {v.id}
          </button>
        ))}
      </div>
    </div>
  );
}

"use client";

// Step 1 · "Have you used any of these?" (canvas boards Platforms and
// Web-Platforms). Two tiles to a row, each venue's own mark beside its name,
// "Other" in text only; a picked tile takes the 2px green edge and the check
// badge. Continue is always enabled (nothing picked is a fine answer).
//
// The quiet "Use a different account" lives here, on the first step only:
// /onboarding is a mandatory gate, so the person who signed in with the wrong
// account needs a way out that does not depend on finishing the steps.
/* eslint-disable @next/next/no-img-element -- six small static marks; next/image adds nothing. */
import { cn } from "@/lib/utils";
import { PLATFORMS, type PlatformId } from "./presets";
import { CheckIcon } from "./icons";
import { ContinueButton, StepHeading, StepShell, type StepNav } from "./StepShell";

export function PlatformsStep({
  nav,
  picks,
  onToggle,
  onContinue,
  busy,
  onSwitchAccount,
  switching,
}: {
  nav: StepNav;
  picks: readonly PlatformId[];
  onToggle: (id: PlatformId) => void;
  onContinue: () => void;
  busy: boolean;
  onSwitchAccount: () => void;
  switching: boolean;
}) {
  return (
    <StepShell {...nav} footer={<ContinueButton onClick={onContinue} busy={busy} />}>
      <div className="pt-[30px]">
        <StepHeading title="Have you used any of these?" sub="Pick any that apply, or continue without one." />
      </div>

      <div className="pt-7 md:pt-[26px]">
        <div role="group" aria-label="Platforms you have used" className="grid grid-cols-2 gap-2.5">
          {PLATFORMS.map((p) => {
            const on = picks.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  if (!busy) onToggle(p.id);
                }}
                aria-disabled={busy || undefined}
                className={cn(
                  "relative flex h-16 min-w-0 items-center justify-center gap-[clamp(6px,2.6vw,10px)] rounded-[18px] border bg-[#141416] px-[clamp(8px,3.6vw,14px)] text-[length:clamp(14px,4.1vw,16px)] font-bold text-white",
                  "transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black aria-disabled:cursor-not-allowed",
                  on ? "border-[#4ade80] shadow-[inset_0_0_0_1px_#4ade80]" : "border-[#2c2c31] hover:border-[#3f3f46]"
                )}
              >
                {p.logo ? (
                  <img src={p.logo} alt="" width={p.w} height={p.h} className="block h-[22px] w-auto flex-none" />
                ) : null}
                <span className="min-w-0 truncate">{p.label}</span>
                {on ? (
                  <span
                    aria-hidden="true"
                    className="absolute -right-[7px] -top-[7px] flex h-5 w-5 items-center justify-center rounded-full bg-[#4ade80] shadow-[0_0_0_2px_#000000]"
                  >
                    <CheckIcon size={11} weight={3.6} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex justify-center pt-5">
        <button
          type="button"
          onClick={onSwitchAccount}
          disabled={switching}
          className="min-h-11 rounded-[10px] px-3 text-[14px] font-normal text-[#a1a1aa] underline underline-offset-2 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white motion-reduce:transition-none disabled:cursor-default disabled:opacity-60"
        >
          {switching ? "Signing out…" : "Use a different account"}
        </button>
      </div>
    </StepShell>
  );
}

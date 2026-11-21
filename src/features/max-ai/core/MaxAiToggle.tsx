"use client";
// The one on/off control, used by both sizes. Track and knob are Sigma's
// existing switch recipes: `md` is the 46×26 switch from the create console
// (CreateConsole.tsx MarketingBoltOn), `sm` is FilterSwitch's toolbar size.
import { cn } from "../host";
import { COPY } from "../copy";
import { useMaxAi } from "./MaxAiProvider";

export function MaxAiMark({ className }: { className?: string }) {
  return (
    <span className={cn("font-extrabold tracking-tight text-white", className)}>
      {COPY.brand}{" "}
      <span className="text-green-400" style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.55)" }}>
        {COPY.brandAccent}
      </span>
    </span>
  );
}

export function MaxAiToggle({
  size = "md",
  showState = true,
  className,
}: {
  size?: "md" | "sm";
  showState?: boolean;
  className?: string;
}) {
  const { enabled, setEnabled } = useMaxAi();
  const md = size === "md";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={COPY.toggleAria}
      onClick={() => setEnabled(!enabled)}
      className={cn(
        "group inline-flex items-center gap-2 rounded-full focus-visible:outline-none",
        className
      )}
    >
      {showState && (
        <span
          className={cn(
            "font-extrabold uppercase tracking-wider tabular-nums",
            md ? "text-[11px]" : "text-[9px]",
            enabled ? "text-green-300" : "text-[#8b938b]"
          )}
        >
          {enabled ? COPY.toggleOn : COPY.toggleOff}
        </span>
      )}
      <span
        className={cn(
          "relative box-border shrink-0 rounded-full border transition-colors duration-150",
          "group-focus-visible:ring-2 group-focus-visible:ring-white",
          md ? "h-[26px] w-[46px]" : "h-4 w-7",
          enabled ? "border-green-400 bg-green-500" : "border-[#343a34] bg-[#1e221e]"
        )}
      >
        <span
          className={cn(
            "absolute rounded-full shadow-[0_1px_2px_rgba(0,0,0,0.5)] transition-[left,background-color] duration-150",
            md ? "top-[2px] h-[20px] w-[20px]" : "top-[1px] h-3 w-3",
            enabled
              ? cn("bg-black", md ? "left-[22px]" : "left-[13px]")
              : cn("bg-[#8a938a]", md ? "left-[2px]" : "left-[1px]")
          )}
        />
      </span>
    </button>
  );
}

/** Compliance line. Rendered wherever a signal is shown. */
export function Disclaimer({ long, className }: { long?: boolean; className?: string }) {
  return (
    <p className={cn("text-[10px] font-semibold text-[#646c64]", className)}>
      {long ? COPY.disclaimerLong : COPY.disclaimer}
    </p>
  );
}

export function MockTag({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "rounded border border-[#2c322c] px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-[#8b938b]",
        className
      )}
    >
      {COPY.mock}
    </span>
  );
}

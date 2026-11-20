"use client";
// Pre-trade check card. A green PASS or red NO TRADE badge, the single biggest
// reason, and the seven checks. It grades the ticket the user wrote — it does
// not suggest a trade and it never blocks the confirm step.
import { Check, Minus, X } from "lucide-react";
import { cn } from "../host";
import { MICRO } from "../tokens";
import { ConfidenceWheel } from "./ConfidenceWheel";
import { Disclaimer } from "./MaxAiToggle";
import type { CheckResult } from "./riskCheck";
import { BannerVariant, DialVariant, LedgerVariant, QuietVariant } from "./variants/PreTradeVariants";
import { useVariant } from "./variants/useVariant";

export function VerdictBadge({ verdict }: { verdict: CheckResult["verdict"] }) {
  const pass = verdict === "PASS";
  return (
    <span
      className={cn(
        "rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider",
        pass ? "bg-[#4ade80] text-[#052e16]" : "bg-[#fb7185] text-[#450a12]"
      )}
    >
      {verdict}
    </span>
  );
}

export function PreTradeCheck({
  result,
  compact = false,
  className,
}: {
  result: CheckResult;
  compact?: boolean;
  className?: string;
}) {
  // Design review: `?maxv=1..5` or the corner switcher picks the layout. The
  // result is the same in every variant; 1 is the original card below.
  const variant = useVariant();
  if (variant === 2) return <DialVariant result={result} compact={compact} className={className} />;
  if (variant === 3) return <LedgerVariant result={result} compact={compact} className={className} />;
  if (variant === 4) return <BannerVariant result={result} compact={compact} className={className} />;
  if (variant === 5) return <QuietVariant result={result} compact={compact} className={className} />;
  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <span className={MICRO}>Pre-trade check</span>
        <VerdictBadge verdict={result.verdict} />
      </div>
      <p className={cn("mt-1.5 font-semibold text-white", compact ? "text-[11.5px]" : "text-[12.5px]")}>
        {result.reason}
      </p>
      <ConfidenceWheel result={result} size={compact ? 44 : 52} className="mt-2.5" />
      <ul className={cn("mt-3", compact ? "space-y-1" : "space-y-1.5")}>
        {result.items.map((i) => (
          <li key={i.key} className="flex items-start gap-2">
            <span
              className={cn(
                "mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full",
                i.pass == null
                  ? "bg-[#1e221e] text-[#8b938b]"
                  : i.pass
                    ? "bg-green-500/[0.16] text-green-300"
                    : "bg-[#fb7185]/[0.16] text-[#fb7185]"
              )}
            >
              {i.pass == null ? (
                <Minus size={10} strokeWidth={3} />
              ) : i.pass ? (
                <Check size={10} strokeWidth={3} />
              ) : (
                <X size={10} strokeWidth={3} />
              )}
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] font-bold text-white">{i.label}</span>
              {!compact && <span className="block text-[11px] text-[#8b938b]">{i.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[10px] font-semibold text-[#646c64]">
        A risk check on your own ticket, not a trade call.
      </p>
      <Disclaimer />
    </div>
  );
}

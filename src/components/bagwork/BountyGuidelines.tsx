"use client";

// Bag Work — content guardrails box. Collapsible amber panel; degen fun stays,
// harm doesn't.

import { useState } from "react";
import { ShieldAlert, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { BOUNTY_GUIDELINES, GUIDELINES_HEADLINE, GUIDELINES_SUB } from "@/lib/bagwork/guidelines";

export function BountyGuidelines({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-xl border border-amber-400/30 bg-amber-400/[0.06]">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left">
        <ShieldAlert size={16} className="shrink-0 text-amber-300" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold text-amber-100">{GUIDELINES_HEADLINE}</div>
          <div className="text-[11.5px] leading-snug text-amber-200/70">{GUIDELINES_SUB}</div>
        </div>
        <ChevronDown size={16} className={cn("shrink-0 text-amber-300/80 transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div className="grid gap-1.5 border-t border-amber-400/20 px-3.5 py-3">
          {BOUNTY_GUIDELINES.map((g) => (
            <div key={g.key} className="text-[12px] leading-snug">
              <span className="font-bold text-amber-200">{g.title}:</span>{" "}
              <span className="text-amber-100/70">{g.body}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

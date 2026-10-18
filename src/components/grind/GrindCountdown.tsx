"use client";

// The pre-launch grind window's countdown — the chip that sits on the chat
// header's eye line, left of the + (founder 2026-10-16).
//
// ⚠️ NEITHER HALF OF THIS IS NEW. The tick comes from semiShared's
// useBandCountdown (the same 1s interval the pre-sale and prediction bands
// run on) and the wording from lib/bagwork's formatCountdown. What this adds
// is the pairing: BandCountdown renders a seven-segment LCD, which is right
// for a band and far too loud for a header chip — and its HH:MM:SS would
// read "504:00:00" on a 21-day window, which is a number nobody parses.
// formatCountdown collapses that to "20d 23h".
//
// The window is whatever the creator picked when they switched on pre-launch
// marketing (the founder's 2026-10-17 retitle): 24h at the short end, 21d at
// the long one. "Airdrop window" in the chip's hover is the founder's own P4
// word for it and stays.

import { useBandCountdown } from "@/components/dock/semiShared";
import { formatCountdown } from "@/lib/bagwork/format";
import { Timer } from "lucide-react";
import { cn } from "@/lib/utils";

export function GrindCountdown({
  closesAt,
  windowLabel,
}: {
  /** ISO deadline, computed server-side so the first client paint agrees. */
  closesAt: string;
  /** "7d" / "24h" — the window the creator chose, for the hover. */
  windowLabel: string;
}) {
  const { ms, closed } = useBandCountdown(closesAt);
  const { text, urgent } = formatCountdown(ms);

  return (
    <span
      data-testid="chat-header-grind-countdown"
      title={
        closed
          ? "The airdrop window has closed"
          : `${text} left of this pre-launch's ${windowLabel} airdrop window`
      }
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-bold tabular-nums transition-colors",
        closed
          ? "border-ink-700 bg-ink-900/70 text-ink-500"
          : urgent
            ? // Under an hour: the allocation burns at zero, so the last
              // stretch should not look like the first.
              "border-[#f87171]/40 bg-[#f87171]/10 text-[#f87171]"
            : "border-ink-700 bg-ink-900/70 text-amber-300"
      )}
    >
      <Timer size={13} strokeWidth={2.5} aria-hidden />
      {closed ? "Closed" : text}
    </span>
  );
}

// The screen of a list with nothing in it, on a phone: the greyed Sigma mark
// over one sentence (the founder's reference of 2026-12-24, "No one you follow
// is holding"). 2026-12-26, of the profile's "No open positions": "This faint
// greyed out sigma symbol should appear in every column when there is no data
// to display". So every list a phone shows has it, one that could not be read
// included: the phone's own lists draw EmptyList, and a page the phone still
// shares with the desktop puts EmptyMark (`lg:hidden`) over its own words. The
// desktop's lists keep their own.

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SigmaMark } from "./SigmaMark";

/** The box and the sentence, for a screen that is itself a button. */
export const EMPTY_BOX = "flex w-full flex-col items-center px-6 pb-10 pt-[58px] text-center";
export const EMPTY_WORDS = "mt-[33px] text-[16px] font-medium leading-[22px] text-[#6b6c76]";

export function EmptyMark({ className }: { className?: string }) {
  return (
    <span className={cn("flex justify-center opacity-20 [filter:grayscale(1)_brightness(0.62)]", className)} aria-hidden="true">
      <SigmaMark size={62} title="" />
    </span>
  );
}

export function EmptyList({
  words,
  under,
  action,
}: {
  words: ReactNode;
  under?: string;
  action?: { label: string; icon?: ReactNode; onClick: () => void };
}) {
  return (
    <div className={EMPTY_BOX}>
      <EmptyMark />
      <p className={EMPTY_WORDS}>{words}</p>
      {under ? <p className="mt-1.5 max-w-[32ch] text-[14px] leading-[19px] text-[#6b6c76]">{under}</p> : null}
      {action ? (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-5 inline-flex h-[38px] items-center gap-1.5 rounded-[10px] border border-[#232723] bg-[#151815] px-4 text-[14px] font-semibold text-[#fff] focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          {action.icon}
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

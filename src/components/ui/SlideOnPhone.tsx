"use client";

// ONE ASK, AND ONLY ONE. The founder, 2026-12-29: "No secondary asks beyond the slide to buy or
// slide to sell." No wallet asks again behind a button any more, so on a phone what moves money
// is a slide, in the windows it shares with the desktop too.
//
// From `lg` up, and until the window has been measured, the button stands as it is. The slide is
// fetched on a phone alone, so its styles never reach a desktop's page.

import type { ReactNode } from "react";
import dynamic from "next/dynamic";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";

const Slide = dynamic(() => import("@/components/token/phone/SlideToConfirm").then((m) => m.SlideToConfirm), {
  ssr: false,
  loading: () => <div className="h-14 w-full rounded-[14px] border border-[#232723] bg-[#111311]" aria-hidden="true" />,
});

export function SlideOnPhone({
  when = true,
  label,
  sell = false,
  ready,
  busy,
  onConfirm,
  onBlockedTap,
  className,
  children,
}: {
  /** What stands here would move money now. When it would not ("Sign in", "Sold out"), it stays
   *  the button it is. */
  when?: boolean;
  label: string;
  /** Rose, as a sale is. */
  sell?: boolean;
  ready: boolean;
  busy: boolean;
  onConfirm: () => void;
  onBlockedTap?: () => void;
  /** The room round the slide, and the size of its words (--slide-words). */
  className?: string;
  /** The button. */
  children: ReactNode;
}) {
  const phone = usePhoneLayout();
  if (!phone || !when) return <>{children}</>;
  return (
    <div className={className}>
      <Slide label={label} side={sell ? "sell" : "buy"} ready={ready && !busy} busy={busy} onConfirm={onConfirm} onBlockedTap={onBlockedTap} />
    </div>
  );
}

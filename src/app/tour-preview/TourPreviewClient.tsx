"use client";

// /tour-preview's client half (dev only; see page.tsx): the real TourOverlay,
// portalled into <body> after mount as TourEntry does, with the URL's
// fixtures. The claim never moves (onClaim does nothing), no resume point is
// written (onSubscribe does nothing), and closing shows which stage closed,
// with Reopen.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { TourOverlay } from "@/components/tour/TourOverlay";
import type { TourStage } from "@/components/tour/tour-shared";
import type { XResult } from "@/components/onboarding/steps/steps";
import type { ConnectedAppsState } from "@/lib/connected-apps/providers";

const noop = () => {};

export function TourPreviewClient({
  initialIndex,
  connect,
  xReturn,
}: {
  initialIndex: number;
  connect: ConnectedAppsState;
  xReturn: XResult | null;
}) {
  const [mounted, setMounted] = useState(false);
  const [closed, setClosed] = useState<TourStage | null>(null);
  // Bumped by Reopen, so the tour starts over on the URL's slide.
  const [run, setRun] = useState(0);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) return null;

  if (closed) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center gap-3 bg-black p-6 text-[14px] text-white">
        <p>{`Closed (${closed})`}</p>
        <button
          type="button"
          onClick={() => {
            setClosed(null);
            setRun((n) => n + 1);
          }}
          className="min-h-11 rounded-[10px] border border-[#2c2c31] bg-[#141416] px-4 font-semibold text-white hover:border-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          Reopen
        </button>
      </main>
    );
  }

  return createPortal(
    <TourOverlay
      key={run}
      initialIndex={initialIndex}
      claim="idle"
      onClaim={noop}
      onClose={setClosed}
      onSubscribe={noop}
      connect={connect}
      xReturn={xReturn}
    />,
    document.body
  );
}

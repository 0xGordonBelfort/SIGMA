"use client";

// CreatorSubscribeButton — the profile-header Subscribe control.
// Self-contained: fetches GET /api/creator-subs/[username] and renders
//   • nothing while loading / when the creator hasn't enabled subs
//   • "Subscribe · $X/mo" → opens CreatorSubscribeModal (item-2 flow)
//   • "Subscribed ✓" (green chip) when live — click for a small menu
//     with the immediate-cancel action (POST cancel; no refunds,
//     access ends now — stated in the menu).
// Also used by gated PostCards via the `compact` variant.

import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { CreatorSubscribeModal } from "./CreatorSubscribeModal";

interface Status {
  enabled: boolean;
  priceUsd: number | null;
  subscribed: boolean;
  subStatus: string | null;
}

export function CreatorSubscribeButton({
  username,
  displayName,
  compact = false,
}: {
  username: string;
  displayName?: string | null;
  compact?: boolean;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(() => {
    fetch(`/api/creator-subs/${username}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: Status | null) => data && setStatus(data))
      .catch(() => {
        // Status unknown: the button stays hidden rather than offering a
        // subscription it cannot price.
      });
  }, [username]);

  useEffect(() => {
    load();
  }, [load]);

  if (!status?.enabled || status.subStatus === "SELF") return null;

  async function cancel() {
    setCancelling(true);
    try {
      const res = await fetch(`/api/creator-subs/${username}/cancel`, {
        method: "POST",
      });
      if (res.ok) {
        setMenuOpen(false);
        load();
      }
    } finally {
      setCancelling(false);
    }
  }

  return (
    <>
      {status.subscribed ? (
        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className={cn(
              "rounded-full border border-green-400/60 bg-green-400/10 text-green-300 font-bold inline-flex items-center gap-1.5 transition hover:bg-green-400/20",
              compact ? "h-7 px-2.5 text-[11px]" : "h-8 px-3 text-[12px]"
            )}
          >
            <Check size={12} strokeWidth={3} />
            Subscribed
          </button>
          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setMenuOpen(false)}
              />
              <div className="absolute z-40 mt-1 right-0 w-60 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl p-3">
                <p className="text-[11px] text-ink-300 leading-snug">
                  Cancel your subscription to @{username}? Access ends
                  immediately — the paid period isn&apos;t refunded.
                </p>
                <button
                  type="button"
                  onClick={() => void cancel()}
                  disabled={cancelling}
                  className="mt-2 w-full h-8 rounded-lg bg-red-500/90 hover:bg-red-400 text-black text-[11px] font-extrabold transition inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  {cancelling && <Loader2 size={11} className="animate-spin" />}
                  Cancel subscription
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className={cn(
            "rounded-full bg-green-500 hover:bg-green-400 text-black font-extrabold inline-flex items-center gap-1.5 transition active:scale-[0.97]",
            compact ? "h-7 px-2.5 text-[11px]" : "h-8 px-3 text-[12px]"
          )}
        >
          <Lock size={12} strokeWidth={2.5} />
          Subscribe · ${status.priceUsd}/mo
        </button>
      )}

      <CreatorSubscribeModal
        creator={{ username, displayName }}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSubscribed={load}
      />
    </>
  );
}

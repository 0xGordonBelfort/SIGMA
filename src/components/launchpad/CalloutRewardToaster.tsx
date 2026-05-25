"use client";

// CalloutRewardToaster — app-wide listener that pops an exciting toast
// whenever one of the viewer's 📣 calls climbs to a new multiple and
// earns bonus Diamond Points. The resolver cron broadcasts a "climb"
// event on `callouts:<userId>`; we subscribe (same realtime pattern as
// the prediction-market streams) and toast it, wherever the user is.
//
// Mounted once in the (app) layout with the current user's id.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Megaphone } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

interface ClimbToast {
  id: number;
  subjectName: string | null;
  multiple: number;
  amount: number;
}

export function CalloutRewardToaster({ userId }: { userId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [toasts, setToasts] = useState<ClimbToast[]>([]);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!userId) return;
    let nextId = 1;
    const channel = supabase
      .channel(`callouts:${userId}`)
      .on("broadcast", { event: "climb" }, ({ payload }) => {
        const p = (payload ?? {}) as {
          subjectName?: string | null;
          multiple?: number;
          amount?: number;
        };
        if (typeof p.multiple !== "number" || typeof p.amount !== "number") {
          return;
        }
        const id = nextId++;
        setToasts((prev) =>
          [
            ...prev,
            {
              id,
              subjectName: p.subjectName ?? null,
              multiple: p.multiple!,
              amount: p.amount!,
            },
          ].slice(-3)
        );
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, 6500);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, supabase]);

  if (!mounted || toasts.length === 0) return null;

  return createPortal(
    <div
      className="fixed bottom-6 right-4 z-[260] flex flex-col gap-2 items-end pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto max-w-xs rounded-2xl border border-green-400/50 bg-black/90 backdrop-blur px-4 py-3 animate-sigma-fade-in"
          style={{
            boxShadow:
              "0 0 18px rgba(74,222,128,0.3), 0 12px 40px rgba(0,0,0,0.6)",
          }}
        >
          <div className="flex items-center gap-1.5 text-green-300 text-[11px] font-extrabold uppercase tracking-wider">
            <Megaphone size={13} /> Your call is climbing 🚀
          </div>
          <div className="mt-1 text-white text-sm font-bold">
            {t.subjectName ? (
              <>
                <span className="text-green-300">{t.subjectName}</span> just hit{" "}
              </>
            ) : (
              <>Your call just hit </>
            )}
            <span className="text-green-300 tabular-nums">{t.multiple}×</span>
          </div>
          <div className="mt-0.5 text-[13px] font-extrabold text-white tabular-nums">
            +{t.amount.toLocaleString()} Diamond Points 💎
          </div>
        </div>
      ))}
    </div>,
    document.body
  );
}

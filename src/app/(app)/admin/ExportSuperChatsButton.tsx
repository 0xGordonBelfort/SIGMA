"use client";

// CSV download trigger. Hits the admin export endpoint and streams the
// blob to a hidden anchor so the browser saves it with the right name.
//
// Two variants:
//   · "default" (prominent white pill) — used by the legacy
//     SuperChatAnalytics surface.
//   · "subtle"  (compact dark chip) — used by the redesigned
//     Revenue card so the CSV affordance sits in the bottom-right
//     corner without competing for attention with the revenue
//     tiles above it.

import { useState } from "react";
import { cn } from "@/lib/utils";
import { Download, Loader2 } from "lucide-react";

export function ExportSuperChatsButton({
  total,
  variant = "default",
}: {
  total: number;
  variant?: "default" | "subtle";
}) {
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/super-chats/export", {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sigma-super-chats-${new Date()
        .toISOString()
        .slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Revoke after a beat so the browser actually starts the download.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      alert(`Export failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const isSubtle = variant === "subtle";
  const disabled = busy || total === 0;

  return (
    <button
      type="button"
      onClick={download}
      disabled={disabled}
      title={total === 0 ? "No paid super chats to export" : "Download CSV"}
      className={cn(
        "inline-flex items-center gap-1.5 font-bold transition-all duration-150 ease-out",
        "disabled:opacity-50 disabled:cursor-not-allowed",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/30",
        isSubtle
          ? // Compact dark chip — disappears into the card chrome
            // until the user looks for it.
            cn(
              "h-7 px-2.5 rounded-full text-[11px] text-ink-300",
              "bg-ink-900/40 border border-ink-700/70",
              !disabled &&
                "hover:text-white hover:bg-ink-800 hover:border-ink-600 active:scale-[0.97]"
            )
          : // Default prominent pill used by legacy callers.
            "h-9 px-3 rounded-full bg-white text-black text-xs hover:bg-ink-200 active:scale-[0.97]"
      )}
    >
      {busy ? (
        <Loader2 size={isSubtle ? 11 : 13} className="animate-spin" />
      ) : (
        <Download size={isSubtle ? 11 : 13} />
      )}
      Export CSV
    </button>
  );
}

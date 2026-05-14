"use client";

// CSV download trigger. Hits the admin export endpoint and streams the
// blob to a hidden anchor so the browser saves it with the right name.
import { useState } from "react";
import { Download, Loader2 } from "lucide-react";

export function ExportSuperChatsButton({ total }: { total: number }) {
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

  return (
    <button
      type="button"
      onClick={download}
      disabled={busy || total === 0}
      title={
        total === 0 ? "No paid super chats to export" : "Download CSV"
      }
      className="h-9 px-3 rounded-full bg-white text-black text-xs font-bold inline-flex items-center gap-1.5 hover:bg-ink-200 transition disabled:opacity-50"
    >
      {busy ? (
        <Loader2 size={13} className="animate-spin" />
      ) : (
        <Download size={13} />
      )}
      Export CSV
    </button>
  );
}

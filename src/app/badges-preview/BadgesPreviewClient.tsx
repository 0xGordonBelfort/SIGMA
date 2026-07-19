"use client";

// Client half of /badges-preview — keeps the REAL BadgesModal mounted
// and open. "Close" just re-opens after a beat so the preview can't
// strand itself on an empty page.
import { useEffect, useState } from "react";
import { BadgesModal } from "@/components/org/BadgesModal";

export function BadgesPreviewClient() {
  const [open, setOpen] = useState(true);

  // Re-open shortly after any close (Esc / backdrop) — the modal is the
  // whole point of the page.
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => setOpen(true), 400);
    return () => clearTimeout(t);
  }, [open]);

  return (
    <div className="min-h-screen bg-ink-900">
      <BadgesModal open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

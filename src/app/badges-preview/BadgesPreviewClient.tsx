"use client";

// Client half of /badges-preview — keeps the REAL BadgesModal mounted
// and open. "Close" just re-opens after a beat so the preview can't
// strand itself on an empty page.
//
// The floating toggle (top-left, above the modal's z-index) switches
// the demo state so BOTH Team Delta presentations are screenshotable
// sessionless: "No org" (Delta grayed out — requires an active Gold
// org) vs "ACTIVE Gold org" (Delta live, CTA → the org dashboard's
// team section). The modal is keyed on the state so it remounts clean.
import { useEffect, useState } from "react";
import { BadgesModal } from "@/components/org/BadgesModal";

export function BadgesPreviewClient() {
  const [open, setOpen] = useState(true);
  const [hasActiveOrg, setHasActiveOrg] = useState(false);

  // Re-open shortly after any close (Esc / backdrop) — the modal is the
  // whole point of the page.
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => setOpen(true), 400);
    return () => clearTimeout(t);
  }, [open]);

  return (
    <div className="min-h-screen bg-ink-900">
      <div className="fixed top-3 left-3 z-[300] flex gap-2">
        <button
          type="button"
          onClick={() => setHasActiveOrg(false)}
          className={
            "h-8 px-3 rounded-lg border text-[12px] font-bold transition " +
            (!hasActiveOrg
              ? "border-green-400/60 bg-green-400/10 text-green-300"
              : "border-ink-700 bg-ink-900 text-ink-300 hover:text-white")
          }
        >
          Demo: no org
        </button>
        <button
          type="button"
          onClick={() => setHasActiveOrg(true)}
          className={
            "h-8 px-3 rounded-lg border text-[12px] font-bold transition " +
            (hasActiveOrg
              ? "border-green-400/60 bg-green-400/10 text-green-300"
              : "border-ink-700 bg-ink-900 text-ink-300 hover:text-white")
          }
        >
          Demo: ACTIVE Gold org
        </button>
      </div>
      <BadgesModal
        key={hasActiveOrg ? "org" : "no-org"}
        open={open}
        onClose={() => setOpen(false)}
        demo={{
          goldOrg: hasActiveOrg
            ? { slug: "builder-corp", status: "ACTIVE" }
            : null,
        }}
      />
    </div>
  );
}

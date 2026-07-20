"use client";

// MaxShellOrb — round 33 (items 3-6): Max's persistent presence in the
// shell. The REAL awakened orb visual (MaxOrb — the particle-wireframe
// sphere from the Max AI modal, in its steady post-awakening state)
// floats top-right in the ~30px gap band between the 60px platform bar
// and the page's carousel. No plate, no border — just the orb. It
// renders at the SAME spot on every desktop page: AppShell mounts it
// app-wide, and the standalone preview shells (e.g. /trenches-preview)
// mirror the mount like they mirror the rest of the shell chrome.
//
// Click behavior splits on whether a Docking Station can actually be
// on screen:
//   • Dock-capable (a dock page viewed ≥1440px, where DockColumn
//     renders) — the orb TOGGLES the dock: retracts the column toward
//     itself, extends it back (DockUxContext).
//   • Everywhere else — dock-less pages, or a dock page on a viewport
//     under 1440px where the column is CSS-hidden — the orb falls back
//     to its native job and opens the Max AI modal.

import { useEffect, useState } from "react";
import { MaxOrb } from "./MaxOrb";
import { MaxAIModal } from "./MaxAIModal";
import { useDockUx } from "@/components/dock/DockUxContext";

export function MaxShellOrb({
  dockCapable = false,
}: {
  /** Whether the current page hosts a Docking Station column (AppShell
   *  passes its isDockPage). Preview shells without a dock omit it. */
  dockCapable?: boolean;
}) {
  const { dockExtended, toggleDock } = useDockUx();
  const [maxOpen, setMaxOpen] = useState(false);

  // Same matchMedia gate as DockColumn — the dock column only exists at
  // ≥1440px; below that the orb reverts to opening Max.
  const [wideDesktop, setWideDesktop] = useState(false);
  useEffect(() => {
    const mql = window.matchMedia("(min-width: 1440px)");
    setWideDesktop(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setWideDesktop(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  const togglesDock = dockCapable && wideDesktop;

  return (
    <>
      {/* Fixed in the header↔carousel gap band: the bar is 60px tall and
          the band spans roughly 60–90px, so a 32px orb pinned at 60px
          sits centered in it, top-RIGHT — directly over the corner the
          dock retracts toward. z-40 keeps it under the z-50 bar (and its
          dropdowns) but over page content. The button is transparent —
          the orb floats with no background plate or border. */}
      <button
        type="button"
        data-testid="shell-max-orb"
        aria-label={
          togglesDock
            ? dockExtended
              ? "Retract the dock"
              : "Extend the dock"
            : "Open Max AI"
        }
        title="Max"
        onClick={() => (togglesDock ? toggleDock() : setMaxOpen(true))}
        className="hidden lg:inline-flex fixed top-[60px] right-3 z-40 h-8 w-8 items-center justify-center cursor-pointer"
      >
        <MaxOrb size={32} breathing className="pointer-events-none" />
      </button>

      {/* The orb's native destination — the same MaxAIModal the sidebar
          row opens (it returns null while closed, exactly like the
          sidebar's always-mounted copy). */}
      <MaxAIModal open={maxOpen} onClose={() => setMaxOpen(false)} />
    </>
  );
}

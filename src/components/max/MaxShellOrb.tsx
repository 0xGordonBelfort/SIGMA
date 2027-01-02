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
//   • Dock-capable (a dock page viewed ≥1200px, where DockColumn
//     renders) — the orb TOGGLES the dock: retracts the column toward
//     itself, extends it back (DockUxContext).
//   • Everywhere else — dock-less pages, or a dock page on a viewport
//     under 1200px where the column is CSS-hidden — the orb falls back
//     to its native job and opens the Max AI modal.

import { useState } from "react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { MaxOrb } from "./MaxOrb";

// ── LAZY ────────────────────────────────────────────────────────────────
// AppShell mounts this orb on every dock-capable page, so a static import
// here kept the whole Max conversation surface (73.6 KB / 5 modules) in the
// app-wide bundle — and would have silently defeated the same split made in
// LeftSidebar, since one static importer anywhere is enough to pull a module
// back into the initial chunk. Warmed on hover of the orb below.
const maxSurface = warmableLazy(
  () => import("./MaxAIModal"),
  (m) => m.MaxAIModal
);
const MaxAIModal = maxSurface.Component;
const maxChunk = maxSurface.warm;
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";

export function MaxShellOrb({
  dockCapable = false,
}: {
  /** Whether the current page hosts a Docking Station column (AppShell
   *  passes its isDockPage). Preview shells without a dock omit it. */
  dockCapable?: boolean;
}) {
  // Round 35 (item 4): pageDock — a page-requested dock column (the
  // Terminal's cue tabs) — makes the orb a dock toggle exactly like the
  // route-level dock pages.
  const { dockExtended, toggleDock, pageDock } = useDockUx();
  const [maxOpen, setMaxOpen] = useState(false);

  // Same ≥1200px gate as DockColumn — the dock column only exists there;
  // below it the orb reverts to opening Max.
  const wideDesktop = useWideDesktop();
  const togglesDock = (dockCapable || pageDock) && wideDesktop;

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
            : "Open Maxx AI"
        }
        title="Maxx"
        onClick={() => (togglesDock ? toggleDock() : setMaxOpen(true))}
        // Only the non-dock branch opens Max — warm its chunk on hover so
        // that branch's first click never waits on the fetch.
        onMouseEnter={() => {
          if (!togglesDock) void maxChunk();
        }}
        onFocus={() => {
          if (!togglesDock) void maxChunk();
        }}
        className="hidden lg:inline-flex fixed top-[60px] right-3 z-40 h-8 w-8 items-center justify-center cursor-pointer"
      >
        <MaxOrb size={32} breathing className="pointer-events-none" />
      </button>

      {/* The orb's native destination — the same MaxAIModal the sidebar
          row opens. Mount-gated rather than `open`-gated now that it is
          lazy: an always-mounted copy would fetch the chunk on page load.
          Identical output either way — it returned null while closed. */}
      {maxOpen && <MaxAIModal open onClose={() => setMaxOpen(false)} />}
    </>
  );
}

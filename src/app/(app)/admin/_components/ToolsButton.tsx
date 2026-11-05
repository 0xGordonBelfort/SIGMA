"use client";

// Tiny client wrapper that owns the Tools drawer's open state. The
// dashboard's header (a server component) renders this so the
// Tools button stays in the right place visually but the drawer's
// React-state lives inside the client tree.

import { useState } from "react";
import { Wrench } from "lucide-react";
import { ToolsDrawer } from "./ToolsDrawer";

/** `showGrindAddresses` is decided on the SERVER (canViewGrindAddresses) and
 *  only adds the Grind Addresses section; /api/admin/grind-pool enforces it. */
export function ToolsButton({ showGrindAddresses = false }: { showGrindAddresses?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 text-[12px] font-bold text-ink-200 hover:text-white border border-ink-700/70 hover:border-ink-600 bg-ink-900/40 hover:bg-ink-900/70 rounded-full px-3 py-1.5 transition-all duration-150 ease-out hover:-translate-y-px active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/30"
      >
        <Wrench size={12} />
        Tools
      </button>
      <ToolsDrawer open={open} onClose={() => setOpen(false)} showGrindAddresses={showGrindAddresses} />
    </>
  );
}

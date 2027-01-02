"use client";

// MaxDockView — the Docking Station's Max AI takeover (item 14).
//
// Founder direction: "Clicking Max AI in the left navigation should
// populate the docking station for review and iteration." Before
// this, the nav row always opened the overlay — which meant that on
// the exact widescreen layout the dock was built for, asking Max a
// question threw a modal over the feed you were reading.
//
// Same mechanism and same shape as GoLiveDockView: fed to
// useDockUx().setDockOverride, the page-owned takeover (AppShell
// CSS-hides the module stack while an override is set, so module
// scroll/config state survives underneath). It deliberately does NOT
// register in DOCK_MODULES — a takeover is not a module the user
// stacks and reorders, and the registry has a hard dependency on
// DOCK_MODULE_IDS staying in lockstep.
//
// The conditional lives at the CALL SITE (LeftSidebar), not here:
// the dock column only exists at >=1200px (DOCK_MIN_WIDTH_PX) on a dock route, so
// everywhere else the same click still opens <MaxAIModal />. This
// component is only ever mounted where a dock column exists.
//
// It renders the SAME <MaxConsole /> the modal hosts — one
// conversation surface, one design, at the one 520px measure — so
// the dock view and the overlay cannot drift apart.

import { X } from "lucide-react";
import { MaxConsole } from "@/components/max/MaxAIModal";

export function MaxDockView({ onClose }: { onClose: () => void }) {
  return (
    // Height is STATED (override box: shell minus 2px border, py-0 shell —
    // min(908px,100vh−94px)): the dock-semi-view host is
    // auto-height, so h-full collapsed and the thread grew past the shell's
    // clip — the composer input drifted off-screen once a conversation ran
    // longer than the frame.
    <div className="flex h-[min(908px,calc(100vh-94px))] min-h-0 flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-950">
      {/* Dock chrome strip — matches GoLiveDockView so every takeover
          in the column wears the same hat: tracker label left, exit
          right. MaxConsole's own header (identity + voice + new chat)
          sits directly below it.

          The console is deliberately NOT given an `onClose` here: it
          would stack a second ✕ about 20px under this one, and the
          dock's exit belongs on the dock's rail. */}
      <div className="flex shrink-0 items-center justify-between border-b border-ink-700/60 px-3 py-2">
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-ink-400">
          Maxx AI
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Maxx AI"
          title="Close"
          className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white active:scale-95"
        >
          <X size={12} />
        </button>
      </div>
      <div className="min-h-0 flex-1">
        {/* No autoFocus: the dock populates beside a page the user is
            still reading, and stealing focus into the composer would
            scroll their column. The modal, which the user opened
            deliberately and which covers the page, does autofocus. */}
        <MaxConsole />
      </div>
    </div>
  );
}

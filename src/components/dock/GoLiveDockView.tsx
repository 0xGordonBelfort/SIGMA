"use client";

// GoLiveDockView — the Docking Station's Go Live takeover (item 12).
//
// The founder's rule: navigate when the orb is absent, populate the docking
// station when the orb is present. Before this, EVERY surface navigated —
// TopBarContext's default onGoLive pushed /streams/new, and the Terminal's
// startLiveSpace built URLSearchParams and pushed too — so starting a space
// always tore the user off whatever they were doing.
//
// This renders the REAL composer (NewStreamPage), not a copy of it. That
// component owns POST /api/streams, scheduling, privacy/token-gating, the
// Super-Chat wallet choice, the collapsible Advanced drawer and the background
// graphic upload — i.e. exactly the "Go Live info, the advanced menu, and
// graphic upload" this item asks the dock to carry. Duplicating any of it
// would fork a live creation flow, and the two copies would drift the moment
// either changed.
//
// Fed to useDockUx().setDockOverride, the same page-owned takeover mechanism
// the in-dock trade tickets use (AppShell CSS-hides the module stack while an
// override is set, so module scroll/config state survives underneath).

import { X } from "lucide-react";
import {
  GoLiveSurfaceProvider,
  NewStreamPage,
} from "@/components/streams/NewStreamComposer";

export function GoLiveDockView({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900">
      <div className="flex shrink-0 items-center justify-between border-b border-ink-700/60 px-3 py-2">
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-ink-400">
          Go Live
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Go Live"
          title="Close"
          className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white active:scale-95"
        >
          <X size={12} />
        </button>
      </div>
      {/* The composer was written for a full page column, so it scrolls inside
          the 520px dock rather than being re-laid-out here — restyling it for
          this width is a design pass, deliberately not bundled into the
          mechanical conditional this item asked for. */}
      {/* The composer needs the SAME `onClose` this panel's ✕ uses: a
          successful "Go live" opens the v2 live room over this very column,
          so the takeover has to get out of the way first. Handed down as
          context rather than a prop because NewStreamPage is also the
          /streams/new route's default export, and Next type-checks that
          export's props against PageProps. */}
      <GoLiveSurfaceProvider onClose={onClose}>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <NewStreamPage />
        </div>
      </GoLiveSurfaceProvider>
    </div>
  );
}

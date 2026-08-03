"use client";

// GoLiveDockView — the Docking Station's Go Live takeover (item 12).
//
// The founder's rule: populate the docking station when the orb is present,
// fall back to this surface's own MODAL when it is not (GoLiveModalView,
// below). Before item 12, EVERY surface navigated — TopBarContext's default
// onGoLive pushed /streams/new, and the Terminal's startLiveSpace built
// URLSearchParams and pushed too — so starting a space always tore the user
// off whatever they were doing.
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
//
// ── THE OTHER HALF: THE MODAL FALLBACK ──────────────────────────────────
// The founder's rule has always had two halves — "load into the docking
// station when available, otherwise fall back to its own modal" — and only
// the first half was built. The no-dock branch NAVIGATED to /streams/new,
// which is precisely the "tears the user off whatever they were doing" this
// item set out to remove; it just moved the tear from the wide layout to the
// narrow one. GoLiveModalView below is that second half, and it is the
// FOURTH surface to wear the shared TakeoverModalShell — the Diamond
// Leaderboard, the Callout board and Quick Buy (TradeSettingsPanel, via
// SigmaTopBar) came first. Badges reached the same place by a different
// road (its own `variant` prop on BadgesModal, because that storefront
// portals unconditionally and could not be contained by a wrapper).
//
// ONE composer, two chromes — the BadgesModal shape. The dock frame supplies
// a header strip + ✕; the modal shell supplies a scrim, a header + ✕ and
// Escape. Neither wears the other's hat, so there is no doubled chrome, and
// the thing INSIDE both is the identical <NewStreamPage/> under the identical
// GoLiveSurfaceProvider. A fork here would be a fork of a live creation flow.
//
// /streams/new is untouched and still the deep link: it is where the schedule
// flow's /streams/<id>/edit lives, and it is the ChunkErrorPanel's escape
// hatch when the takeover chunk itself fails to download.

import { Radio, X } from "lucide-react";
import { TakeoverModalShell } from "./useDockOrModal";
import {
  GoLiveSurfaceProvider,
  NewStreamPage,
} from "@/components/streams/NewStreamComposer";

/** The ONE thing both presentations mount. The chrome around it is the only
 *  difference between the dock takeover and the modal, which is exactly how
 *  much difference there should be.
 *
 *  `onClose` reaches the composer as CONTEXT, not a prop: NewStreamPage is
 *  also the default export of `src/app/(app)/streams/new/page.tsx`, and Next
 *  type-checks that export's props against PageProps — an extra `onClose`
 *  prop fails that check. The composer needs it because a successful
 *  "Go live" opens the v2 live room, and the surface holding this form has to
 *  get out of the way first. */
function GoLiveComposer({
  onClose,
  className,
}: {
  onClose: () => void;
  className: string;
}) {
  return (
    <GoLiveSurfaceProvider onClose={onClose}>
      <div className={className}>
        <NewStreamPage />
      </div>
    </GoLiveSurfaceProvider>
  );
}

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
      {/* The composer needs the SAME `onClose` this panel's ✕ uses — see
          GoLiveComposer for why that arrives as context. */}
      <GoLiveComposer
        onClose={onClose}
        className="min-h-0 flex-1 overflow-y-auto"
      />
    </div>
  );
}

/** The no-dock presentation: the same composer, floating over the page.
 *
 *  WHY TakeoverModalShell AND NOT A HAND-ROLLED SHEET. It is the platform's
 *  modal branch — the shell useDockOrModal exports beside DockTakeoverFrame,
 *  already worn by the Diamond Leaderboard, the Callout board and Quick Buy.
 *  It brings the scrim, click-outside, Escape, the header ✕ and (the part
 *  that matters for THIS surface) a PortalRootProvider whose frame is a hard
 *  containing block, so nothing inside can escape to <body>.
 *
 *  NO SECOND FRAME. The shell draws the header and the border; this mounts
 *  the composer straight into its body. Wrapping DockTakeoverFrame in here
 *  would produce two headers, two ✕s and two borders — the doubled chrome
 *  BadgesDockView's `variant` prop exists to prevent.
 *
 *  SIZE, AND THE SCROLL THAT COMES WITH IT. The shell is 560 × min(720px,
 *  90vh). That is 40px WIDER than the 520px dock column the composer was
 *  tuned for (so the fields are, if anything, less cramped than in the dock)
 *  and shorter than the dock's min(884px, 100vh−118px) frame. The composer
 *  fits the dock without scrolling when Advanced is collapsed; in a 720px
 *  modal it does not, so this body scrolls — deliberately, and only here.
 *  The alternative was a bespoke taller shell, i.e. a sixth copy of a modal
 *  recipe this repo has spent three rounds consolidating.
 *
 *  THE SCHEDULE WHEEL STILL LANDS RIGHT. The composer picks its sheet
 *  presentation off `useContext(GoLiveSurfaceCtx) !== null`, which is now
 *  non-null HERE too — so the wheel takes the "absolute overlay measured
 *  against my scroll parent" branch instead of the portal-to-body one. That
 *  is the correct branch for a modal as well: the scroll parent it measures
 *  is this body, so the sheet covers exactly the composer it belongs to and
 *  stays inside the frame. The portal branch would have been wrong — the
 *  shell's frame sets `contain: layout style paint`, and a sheet portaled to
 *  <body> would have covered the whole viewport, scrim and all. */
export function GoLiveModalView({ onClose }: { onClose: () => void }) {
  return (
    <TakeoverModalShell
      icon={<Radio size={15} />}
      title="Go Live"
      subtitle="Start a space now, or schedule one for later."
      ariaLabel="Go Live"
      onClose={onClose}
    >
      <GoLiveComposer
        onClose={onClose}
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
      />
    </TakeoverModalShell>
  );
}

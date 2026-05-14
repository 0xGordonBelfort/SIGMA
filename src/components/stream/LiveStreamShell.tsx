"use client";

// Phone-frame modal shell for the live-stream page.
//
// Wraps `<StreamRoom>` in the same centered-on-desktop / full-bleed-
// on-mobile chrome that `DesktopLiveRoomModal` and
// `TestAudioSpaceRoom` already use, AND provides a
// `PortalRootProvider` so MobileLiveLayout's portaled overlays
// (chat drawer, host info modal, profile sheet, ticker overlay,
// invite modal) render INSIDE the frame on desktop instead of
// escaping to `document.body`.
//
// Why this exists as a client component: `/streams/[id]/page.tsx`
// is a server component (it does DB lookups, auth, etc. up front)
// so it can't hold a `useRef`. The frame element needs a ref so
// `PortalRootProvider` can hand it to descendant portals as the
// mount target. We get the ref by extracting the chrome into a
// client component and rendering it as the page's wrapper.
//
// Mirrors `DesktopLiveRoomModal`'s `ModalShell` recipe pixel-for-
// pixel on lg+ — same 520×min(960px, 96vh) phone shape, same
// rounded-3xl ink border, same dark blurred backdrop, same
// containing-block trick (transform + contain + isolation) so
// position-fixed descendants resolve to this frame. Below lg the
// shell becomes a passthrough — mobile keeps its existing
// full-bleed render.

import Link from "next/link";
import { useRef } from "react";
import { X } from "lucide-react";
import { PortalRootProvider } from "@/components/nav/PortalRootContext";
import { MaxAwakeningPrewarm } from "@/components/max/MaxAwakeningPrewarm";
import { cn } from "@/lib/utils";

interface LiveStreamShellProps {
  children: React.ReactNode;
  /** Where the Close-X navigates to. Defaults to "/streams" (the
   *  live-stream index), but a future hand-off / "leave room" flow
   *  could route somewhere else. */
  exitHref?: string;
}

export function LiveStreamShell({
  children,
  exitHref = "/streams",
}: LiveStreamShellProps) {
  // Frame ref — handed to PortalRootProvider so MobileLiveLayout's
  // portaled overlays mount inside this div instead of document.body.
  // The same hook DesktopLiveRoomModal uses; same effect.
  const frameRef = useRef<HTMLDivElement>(null);

  return (
    <div
      className={cn(
        // Mobile path — inline full-bleed.
        "-mx-4 -mt-4 -mb-20 h-[calc(100dvh-3.5rem)]",
        // Desktop path — fixed-overlay modal with backdrop.
        "lg:m-0 lg:fixed lg:inset-0 lg:z-[120] lg:h-auto lg:min-h-screen",
        "lg:flex lg:items-center lg:justify-center lg:px-4 lg:py-6",
        "lg:bg-black/70 lg:backdrop-blur-sm"
      )}
    >
      <div
        ref={frameRef}
        className={cn(
          // Mobile — passthrough, fills the parent.
          "h-full",
          // Desktop — phone-shape frame (matches DesktopLiveRoomModal
          // exactly).
          "lg:relative lg:w-full lg:max-w-[520px] lg:h-[min(960px,96vh)]",
          "lg:rounded-3xl lg:border lg:border-ink-600 lg:bg-black lg:overflow-hidden",
          "lg:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_0_0_1px_rgba(74,222,128,0.15)]"
        )}
        style={{
          // Containing-block trick: makes MobileLiveLayout's
          // position-fixed descendants (chat drawer, ticker overlay,
          // profile sheet, host info modal, invite modal, etc.)
          // resolve to THIS frame on desktop rather than the
          // viewport. Combined with `PortalRootProvider` below — which
          // mounts portaled overlays INSIDE this div — every overlay
          // stays scoped to the frame.
          //   • transform: translateZ(0)  → new containing block
          //   • contain: layout style paint → formal containment
          //   • isolation: isolate          → new stacking context
          // Harmless on mobile, where the frame IS the viewport.
          transform: "translateZ(0)",
          contain: "layout style paint",
          isolation: "isolate",
        }}
      >
        {/* Close button — desktop only. Mirrors the X in
            DesktopLiveRoomModal's ModalShell. */}
        <Link
          href={exitHref}
          aria-label="Close live room"
          className="hidden lg:inline-flex absolute top-2 right-2 z-[140] h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 items-center justify-center text-white hover:bg-black/85 transition"
        >
          <X size={14} />
        </Link>

        {/* PortalRootProvider — every descendant `usePortalRoot()`
            consumer (currently: MobileLiveLayout's ChatDrawer, also
            slated for the host-info modal + profile sheet) reads
            this ref and mounts portals into the frame. Without it
            the chat drawer escapes to document.body and renders
            full-bleed-on-desktop, which is the "chat is full-width"
            bug. */}
        <PortalRootProvider rootRef={frameRef}>{children}</PortalRootProvider>
      </div>
      {/* Hidden awakening-orb prewarm. Runs invisibly for 12s on
          live-room entry so the V8 JIT + GPU filter pipeline are
          warm by the time the user opens the MaxCoPilotDrawer.
          Eliminates the ~2-second stutter that otherwise lands when
          the visible orb first hits its peak draw load.
          Outside the frame container so its clipped 1×1 footprint
          can't interfere with the room's own layout / scrolling. */}
      <MaxAwakeningPrewarm />
    </div>
  );
}

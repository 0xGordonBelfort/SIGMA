"use client";

// useDockOrModal — the ORB-TO-DOCK rule, extracted.
//
// The founder's rule, first written down for Go Live (item 12) and then
// repeated verbatim for Max AI (item 14): NAVIGATE/OVERLAY when the orb is
// absent, POPULATE THE DOCKING STATION when the orb is present. Both call
// sites had grown their own copy of the same six-step dance, and the copies
// had already drifted (TopBarContext cleared ANY override on navigation;
// LeftSidebar correctly cleared only its own). This hook is that dance,
// once, so a third and fourth surface can adopt it in three lines.
//
// ── THE SIX THINGS THIS OWNS, AND WHY EACH ONE EXISTS ───────────────────
//
// 1. THE GATE. `dockAvailable = wideDesktop && (isDockPath || pageDock)` is
//    the EXACT expression AppShell's DockColumn uses to decide whether to
//    mount the column at all (AppShell.tsx: `hidden min-[1200px]:block` +
//    `routeDock || pageDock`). Any looser test and the button sets an
//    override into a column that does not exist — a dead click. The orb IS
//    that column's toggle, so "the orb is present" and "the dock column can
//    exist" are the same condition.
//
// 2. EXTEND BEFORE OVERRIDE. `setDockExtended(true)` must run BEFORE
//    `setDockOverride(node)`. The user's retract choice is remembered for
//    the session (DockUxContext), so on a page where they retracted the
//    dock, setting an override alone paints the panel behind a collapsed
//    aside — which reads as the button doing nothing. Item 12's lesson.
//
// 3. NODE IDENTITY. `dockOverride` is ONE shell-level slot shared by every
//    takeover (Go Live, Max, in-dock trade tickets, the docked live room).
//    We keep a ref to the exact node WE handed it, and every clear is
//    guarded by `ourNode === theCurrentOverride`. Without that guard a
//    surface's cleanup silently evicts whatever another surface docked
//    afterwards — the bug this hook fixes in TopBarContext.
//
// 4. PATHNAME CLEANUP. The override outlives navigation (it is shell state,
//    not page state), so a panel opened on /feed would still be sitting in
//    the column on /profile, over content it has nothing to do with. On
//    pathname change we drop OUR takeover (identity-guarded, per 3).
//
// 5. UNMOUNT CLEANUP. Same argument as 4 for the owner disappearing: a
//    takeover whose owner is gone can still be closed by its own ✕ (the
//    close callback only touches context setters), but nothing else would
//    ever clear it. Identity-guarded, so it can't evict a successor.
//
// 6. THE MODAL FALLBACK. Below 1200px, or off a dock route, there is no
//    column to populate — so the same click opens the surface's modal. The
//    one thing it must never do is nothing. `modalOpen` lives here so call
//    sites don't hand-roll a second piece of state next to the first.
//    TakeoverModalShell portals to <body>: every caller mounts it from
//    inside the left rail's `hidden lg:flex` aside, where a display:none
//    ancestor would swallow it whole. Today's triggers are all unreachable
//    below 1024px anyway, so this is insurance, not a fix — see the note on
//    the shell itself.
//
// ── WHAT THIS DELIBERATELY DOES NOT DO ──────────────────────────────────
// It does not register anything in DOCK_MODULES / DOCK_MODULE_IDS. A
// takeover is not a module the user stacks and reorders, and those two
// lists have a hard compile-time lockstep dependency.
//
// Also exported here: the two SHELLS every dock-or-modal surface wears, so
// the dock chrome (GoLiveDockView / MaxDockView's header strip) and the
// desktop-modal recipe (DesktopLiveRoomModal's containment frame, as copied
// into CalloutLeaderboardModal) each exist once. Pair them with ONE content
// component per surface and the two presentations cannot drift.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDockUx, useWideDesktop } from "./DockUxContext";
import { isDockPath } from "./constants";
import { PortalRootProvider } from "@/components/nav/PortalRootContext";
import { useOptionalLiveRoom } from "@/components/liveroom/LiveRoomController";
import { DockSurfaceRail } from "./surfaces/DockSurfaceRail";
import type { DockSurfaceRef } from "./surfaces/context";

export interface DockOrModalSurface {
  /** True when a Docking Station column can exist here (the orb is
   *  present): ≥1200px AND a dock route (or a page that registered
   *  pageDock). The same expression AppShell gates the column on. */
  dockAvailable: boolean;
  /** True while the dock is showing OUR takeover (not another surface's). */
  isDocked: boolean;
  /** True while the fallback modal is open. */
  modalOpen: boolean;
  /** The one call site helper: dock it if a dock exists, else open the
   *  modal. `renderDock` receives the stable `close` so the panel's own ✕
   *  can dismiss itself. */
  open: (renderDock: (close: () => void) => ReactNode) => void;
  /** Escape hatches for surfaces that need the branches separately. */
  openInDock: (node: ReactNode) => void;
  openModal: () => void;
  /** Closes whichever presentation is open. Stable identity — safe to
   *  capture inside the docked node. */
  close: () => void;
}

export function useDockOrModal(): DockOrModalSurface {
  const pathname = usePathname();
  const wideDesktop = useWideDesktop();
  const { pageDock, dockOverride, setDockOverride, setDockExtended } =
    useDockUx();

  // A DOCKED live room CSS-hides the whole dock shell (AppShell renders the
  // room's fixed z-[85] overlay over the column and `hidden`s the module
  // stack + semi-view slot behind it). Docking a takeover there mounts it
  // invisibly — a dead click that later pops in when the room closes. While
  // the room owns the column, dockAvailable reports false so EVERY consumer
  // (open(), useOpenTokenSemi's direct openInDock branch, the timeline
  // list, Go Live's forced-dock path) falls back to its modal.
  const liveRoom = useOptionalLiveRoom();
  const dockHiddenByRoom =
    liveRoom != null && liveRoom.roomId != null && liveRoom.surface === "dock";
  // (1) The gate — AppShell's own condition, not a looser lookalike.
  const dockAvailable =
    wideDesktop &&
    (isDockPath(pathname ?? "") || pageDock) &&
    !dockHiddenByRoom;

  // (3) The exact node we handed to the shared slot.
  const ownNodeRef = useRef<ReactNode>(null);
  // Latest committed override, readable from callbacks that were created
  // BEFORE it was set (the close handler captured inside the docked node is
  // the important one — a `dockOverride` closure would still read `null`
  // there and skip the clear).
  const liveOverrideRef = useRef<ReactNode>(dockOverride);
  useEffect(() => {
    liveOverrideRef.current = dockOverride;
  }, [dockOverride]);

  const isDocked = dockOverride !== null && dockOverride === ownNodeRef.current;

  const [modalOpen, setModalOpen] = useState(false);

  /** (3) Identity-guarded release: only ever clears OUR takeover. */
  const releaseDock = useCallback(() => {
    const own = ownNodeRef.current;
    ownNodeRef.current = null;
    if (own !== null && liveOverrideRef.current === own) setDockOverride(null);
  }, [setDockOverride]);

  const close = useCallback(() => {
    setModalOpen(false);
    releaseDock();
  }, [releaseDock]);

  const openInDock = useCallback(
    (node: ReactNode) => {
      // (2) Extend FIRST — an override behind a retracted aside reads as a
      // dead button.
      setDockExtended(true);
      // Already ours: the re-extend above IS the action. Re-setting would
      // throw away the live panel's internal state (scroll, form fields).
      if (
        ownNodeRef.current !== null &&
        liveOverrideRef.current === ownNodeRef.current
      ) {
        return;
      }
      ownNodeRef.current = node;
      liveOverrideRef.current = node;
      setDockOverride(node);
    },
    [setDockExtended, setDockOverride]
  );

  const openModal = useCallback(() => setModalOpen(true), []);

  const open = useCallback(
    (renderDock: (close: () => void) => ReactNode) => {
      if (!dockAvailable) {
        openModal();
        return;
      }
      // Clear any modal left over from a narrower viewport before docking.
      // Without this, opening the fallback modal below the dock threshold,
      // widening the window, then triggering again showed BOTH the floating
      // modal and the dock takeover at once — two copies of one surface.
      setModalOpen(false);
      openInDock(renderDock(close));
    },
    [dockAvailable, openInDock, openModal, close]
  );

  // (4) Route change → drop our takeover before it strands over an
  // unrelated page. Depending on the override itself would clear it the
  // instant it was set, so this watches the pathname only.
  useEffect(() => {
    releaseDock();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // (5) Owner unmounts → same argument.
  useEffect(() => releaseDock, [releaseDock]);

  return {
    dockAvailable,
    isDocked,
    modalOpen,
    open,
    openInDock,
    openModal,
    close,
  };
}

/* ─── The dock shell ──────────────────────────────────────────────────── */

/** The chrome every dock takeover wears: a header strip with the label on
 *  the left and the exit ✕ on the right, then the content. Lifted verbatim
 *  from GoLiveDockView / MaxDockView so a fourth takeover cannot invent a
 *  fifth hat. The content scrolls inside the 520px column.
 *
 *  IT FILLS THE COLUMN. This was `h-full`, which silently resolved to auto:
 *  AppShell renders the override into a plain auto-height
 *  `<div data-testid="dock-semi-view">`, and a percentage height against an
 *  indefinite parent collapses to content. Every takeover therefore floated
 *  in the top of the 520×910 shell — the Diamond board left 372px of 842
 *  empty (44%). The height is stated here, once, rather than in each panel:
 *
 *      min(910px, 100vh − 92px)    AppShell's dock-shell (border-box)
 *    −  2px                        its 1px border, top + bottom
 *    −  0px                        its padding: the shell runs px-3 py-0
 *                                  while an OVERRIDE is mounted (module
 *                                  stacks keep p-3 — that box is
 *                                  min(884px, 100vh − 118px) instead)
 *    ─────────────────────────────
 *    = min(908px, 100vh − 94px)    this frame
 *
 *  Keep this in step with dock-shell's own class if that ever changes; the
 *  failure mode is a few px of slack or dock scroll, never broken layout. */
export function DockTakeoverFrame({
  label,
  onClose,
  children,
  /**
   * Drop the header strip AND the body scroll — the child owns both.
   *
   * The strip exists because a takeover evicts the user's own dock stack
   * and needs a labelled way back. That is still true for every panel
   * below (leaderboards, Badges, Dex Boosts, Trade Settings): they have no
   * chrome of their own, so `bare` would strand them.
   *
   * The creator-token ticket is the exception, and only since it grew its
   * own eye-line ✕: the strip then put a SECOND close control, in a black
   * bar, directly above a header that already had one — and its
   * `overflow-y-auto` re-introduced the scrolling that ticket is
   * explicitly sized to avoid, so its own engagement bar could slide out
   * of view inside a frame that was scrolling independently of the dock.
   * `bare` hands both jobs to the child. It is opt-in for exactly that
   * reason: a child that passes it MUST render its own close.
   */
  bare = false,
  /**
   * REDESIGN (feat/dock-semi-redesign, founder round 2): drop the frame's
   * OWN ring entirely and escape the dock shell's px-3 so the child paints
   * full-bleed to the shell's single border — "get rid of the inner
   * border". Opt-in from the creator-token mounts only; every other
   * takeover (and the pre-sale ticket) keeps the shipped double chrome.
   */
  seamless = false,
  /**
   * Makes this takeover a CYCLABLE dock surface (design note
   * docs/dock-marketplace-pass-2026-11-10.md §1.3): the frame draws the
   * surface rail as its first row and registers `surface` + `onClose` with
   * the DockSurfaceDriver. Omit for shell panels (Max, Go Live, Boosts…),
   * which are not in the ring. Outside the driver (the sub-1200px modal
   * branch, preview catalogues) the rail renders nothing.
   */
  surface,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  bare?: boolean;
  seamless?: boolean;
  surface?: DockSurfaceRef;
}) {
  return (
    <div
      className={cn(
        "flex h-[min(908px,calc(100vh-94px))] min-h-0 flex-col overflow-hidden",
        seamless
          ? "-mx-3 rounded-none"
          : "rounded-2xl border border-ink-700 bg-ink-950"
      )}
    >
      {surface && (
        <DockSurfaceRail surface={surface} onClose={onClose} variant="frame" />
      )}
      {!bare && (
        <div className="flex shrink-0 items-center justify-between border-b border-ink-700/60 px-3 py-2">
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-ink-400">
            {label}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${label}`}
            title="Close"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white active:scale-95"
          >
            <X size={12} />
          </button>
        </div>
      )}
      <div
        // `data-dock-frame` marks this as the box a semi-view must size
        // itself to (see useDockFrameHeight). Only meaningful when bare:
        // the scrolling variants let their child be whatever height it
        // wants, which is what the scrollbar is for.
        {...(bare ? { "data-dock-frame": "" } : {})}
        className={cn("min-h-0 flex-1", bare ? "overflow-hidden" : "overflow-y-auto")}
      >
        {children}
      </div>
    </div>
  );
}

/* ─── The modal shell ─────────────────────────────────────────────────── */

/** The desktop-modal recipe, extracted from CalloutLeaderboardModal (which
 *  copied it from DesktopLiveRoomModal — this repo has no shared modal
 *  primitive, which is exactly how the copies started). Markup and classes
 *  are byte-identical to that modal's, so adopting this changes nothing
 *  visually.
 *
 *  The frame is a hard wall for `position: fixed` descendants —
 *  translateZ(0) (new containing block) + contain (formal containment) +
 *  isolation (new stacking context) — and PortalRootProvider hands that
 *  frame to any portaled child so it can't escape to document.body. */
export function TakeoverModalShell({
  icon,
  title,
  subtitle,
  ariaLabel,
  onClose,
  children,
}: {
  icon: ReactNode;
  title: string;
  subtitle?: string;
  ariaLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);

  // Escape closes, matching every other desktop modal in the app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // PORTALLED TO <body>, not rendered in place. Every caller mounts this
  // from inside the left rail — LeftSidebar's own
  // `<aside class="hidden lg:flex …">`, or AccountSwitcherFooter, which
  // renders inside that same aside. Below 1024px Tailwind's `hidden` puts
  // `display:none` on that ancestor, and `position:fixed` does NOT escape a
  // display:none parent, so the modal would sit in the DOM painting nothing.
  //
  // NOT a live bug today, and the comment should not pretend otherwise:
  // below 1024px none of these triggers is reachable either (the rail is
  // gone, and the drawer's AccountSwitcherFooter renders its search row
  // instead of the diamond bar), so the fallback's real range is 1024–1200.
  // The portal is here so that stays true by construction — the moment any
  // trigger appears in the mobile drawer, or a caller mounts this shell from
  // another conditionally-hidden container, the fallback keeps working
  // instead of failing silently.
  //
  // Guarded on `mounted` so the server render and the first client render
  // agree (document does not exist during SSR).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      {/* Backdrop — 70% black, click-to-close. */}
      <button
        type="button"
        aria-label={`Close ${ariaLabel}`}
        onClick={onClose}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm cursor-default"
      />

      <div
        ref={frameRef}
        className="relative flex w-full max-w-[560px] flex-col overflow-hidden rounded-3xl border border-ink-700 bg-ink-950"
        style={{
          // Inline as a safety net in case Tailwind's arbitrary-value
          // classes didn't compile for this file (stale JIT state).
          maxWidth: 560,
          // dvh, not vh: on iOS 90vh measures the LARGE viewport, so the frame
          // was sized ~730px inside a ~680px visible box and the header — which
          // carries the only in-frame ✕ — was pushed off the top.
          maxHeight: "min(720px, 90dvh)",
          transform: "translateZ(0)",
          contain: "layout style paint",
          isolation: "isolate",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        <PortalRootProvider rootRef={frameRef}>
          {/* Header */}
          <div className="flex items-start gap-3 border-b border-white/10 px-5 py-4">
            <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400">
              {icon}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="font-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-ink-200">
                {title}
              </h2>
              {subtitle && (
                <p className="mt-1 text-[11px] leading-snug text-ink-500">
                  {subtitle}
                </p>
              )}
            </div>
            <button
              type="button"
              aria-label={`Close ${ariaLabel}`}
              onClick={onClose}
              // 32px is under the ~40px touch minimum, and this modal branch IS
              // the mobile presentation of every dock takeover — this ✕ is its
              // primary dismiss. Grow the target below lg; the glyph stays 14.
              className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/40 text-ink-300 transition hover:bg-black/70 hover:text-white max-lg:h-10 max-lg:w-10"
            >
              <X size={14} />
            </button>
          </div>

          {/* Body — the ONE content component, same as the dock frame hosts.
              Scrolls: dock-sized content (the token ticket's fixed
              h-[min(884px,100vh-118px)] column) is taller than this frame's
              720px/90vh cap — without a scroll region the engagement bar and
              the buy slider were clipped off unreachable on laptop heights. */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {children}
          </div>
        </PortalRootProvider>
      </div>
    </div>,
    document.body
  );
}

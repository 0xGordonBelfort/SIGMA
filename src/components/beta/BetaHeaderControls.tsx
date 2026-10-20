"use client";

// Beta header controls: the per-viewer demo switch and the feedback-pad
// trigger. TEMPORARY beta control (2026-10-19), removed with this folder.
//
// Self-contained like FratsChatDropdown: no props from the bar, it reads
// useBetaControls() itself and renders nothing outside a beta build, outside
// the (app) layout, or signed out. So every SigmaTopBar mount (the shell bar,
// TradeViewV2's own copy) shows it without being wired, and the dev preview
// routes, which have no provider, never do.
//
// Only the TRIGGERS live here. The pad itself and its open state sit at
// AppShell level (FeedbackPadHost, feedbackPadState.ts), because the shell
// bar returns null on hidden-bar routes and would take them along.

import { useEffect, useId, useRef, useState } from "react";
import { FlaskConical, NotebookPen } from "lucide-react";
import {
  reloadLosses,
  setDemoModeAndReload,
  DEMO_RELOAD_ACCEPTED_ATTR,
  useBetaControls,
} from "@/components/beta/DemoModeContext";
import { TopBarMenuPortal } from "@/components/chrome/SigmaTopBar";
import { useFeedbackNotes } from "@/lib/beta/feedbackNotes";
import {
  toggleFeedbackPad,
  useFeedbackPadOpen,
} from "@/components/beta/feedbackPadState";

// The WatchlistDropdown square (SigmaTopBar), in literal hex so the dev
// preview routes, which never mount TwoToneTheme, render it identically.
const SQUARE =
  "relative h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition";
const SQUARE_IDLE =
  "border-[#232723] bg-[#161916] text-[#8b938b] hover:text-white";
const SQUARE_ACTIVE = "border-[#4ade80]/40 bg-[#4ade80]/10 text-white";

/** What the warning says, or null when a reload loses nothing. */
function reloadWarning(): string | null {
  const l = reloadLosses();
  const notes =
    l.notes > 0
      ? `loses ${l.notes} unsaved ${l.notes === 1 ? "note" : "notes"}${
          l.draft ? " and the draft" : ""
        } — copy or download them first`
      : l.draft
        ? "loses the unsaved draft"
        : null;
  const parts = [
    l.room ? "closes the open room" : null,
    notes,
    l.post ? "discards the post you're writing" : null,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return `Reloading ${parts.join(" and ")}. Press again to switch.`;
}

// A second click that lands this soon after the warning appeared is the tail
// of a double-click or double-tap (some touch browsers report each tap with
// detail 1), never a decision made after reading the warning.
const ARM_GRACE_MS = 400;
const WARN_MS = 6000;

/** The demo-content switch. A flip reloads the page (see DemoModeContext for
 *  why a soft refresh is not enough), so it disables itself once pressed.
 *
 *  TWO-STEP when the reload would destroy something — an open live room, or
 *  feedback notes this browser could not save. Inline, because the viewer
 *  refuses window.confirm: the first click shows what would be lost, a
 *  second deliberate click switches. The second click of a double-click
 *  (e.detail > 1) never counts, and the warning clears after a few seconds.
 *  Used by both the header menu and the pad's header, so both are covered. */
export function BetaDemoSwitch({ on }: { on: boolean }) {
  const [pending, setPending] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const armedAt = useRef(0);
  const warningId = useId();
  useEffect(() => {
    if (!warning) return;
    const t = window.setTimeout(() => setWarning(null), WARN_MS);
    return () => window.clearTimeout(t);
  }, [warning]);
  const state = on ? "Demo content is on" : "Demo content is off";
  return (
    <span className="relative inline-flex shrink-0">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Demo content"
        aria-describedby={warning ? warningId : undefined}
        title={`${state} · switching reloads the page`}
        disabled={pending}
        onClick={(e) => {
          if (e.detail > 1) return;
          // Re-read what a reload would lose NOW: the user may have started a
          // post during the warning. Consent covers only what it named.
          const w = reloadWarning();
          if (warning) {
            if (performance.now() - armedAt.current < ARM_GRACE_MS) return;
            if (w && w !== warning) {
              armedAt.current = performance.now();
              setWarning(w);
              return;
            }
          } else if (w) {
            armedAt.current = performance.now();
            setWarning(w);
            return;
          }
          setWarning(null);
          setPending(true);
          // The warning above already took consent, so the composer's
          // beforeunload guard must not ask a second time: a "Stay" there
          // would leave the cookie flipped under a switch showing the old
          // value. The marker is read by CreatePostModal's guard.
          document.documentElement.setAttribute(DEMO_RELOAD_ACCEPTED_ATTR, "");
          setDemoModeAndReload(!on);
          // Still here after a moment: the reload did not happen. Clear the
          // marker (a later tab close must still prompt) and re-enable the
          // switch so it is never stuck disabled.
          window.setTimeout(() => {
            document.documentElement.removeAttribute(DEMO_RELOAD_ACCEPTED_ATTR);
            setPending(false);
          }, 1500);
        }}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-md border transition disabled:opacity-60 ${
          warning
            ? "border-rose-400/60 bg-rose-500/15"
            : on
              ? "border-[#4ade80]/50 bg-[#4ade80]/25"
              : "border-[#2a2e2a] bg-[#161916]"
        }`}
      >
        <span
          aria-hidden
          className={`absolute top-[2px] h-[14px] w-[14px] rounded-[3px] transition-[left,background-color] ${
            on ? "left-[18px] bg-[#4ade80]" : "left-[2px] bg-[#8b938b]"
          }`}
        />
      </button>
      {warning && (
        // Floats under the switch (right-aligned) so neither host row — the
        // menu's title row, the pad's crowded header — reflows around it.
        <span
          id={warningId}
          role="alert"
          className="absolute right-0 top-full z-10 mt-2 w-[min(15rem,calc(100vw-2rem))] rounded-lg border border-rose-400/30 bg-[#1a1213] px-2.5 py-2 text-left text-[11.5px] font-semibold leading-snug text-rose-200 shadow-[0_16px_40px_-16px_rgba(0,0,0,0.9)]"
        >
          {warning}
        </span>
      )}
    </span>
  );
}

function CountBadge({ count }: { count: number }) {
  // The count comes from localStorage, so it is 0 on the server and during
  // hydration (useFeedbackNotes' server snapshot) and appears after mount.
  if (count <= 0) return null;
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute -right-1.5 -top-1.5 min-w-[16px] rounded-[4px] bg-[#4ade80] px-1 text-center text-[10px] font-extrabold leading-4 text-[#0e100e]"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

function DemoMenuButton({ demoOn }: { demoOn: boolean }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  // The anchor must be a state value, not ref.current read during render:
  // the portal positions off it on the render that opens the menu.
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  useEffect(() => setAnchor(btnRef.current), []);
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label="Demo mode"
        aria-pressed={demoOn}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={demoOn ? "Demo content is on" : "Demo content is off"}
        onClick={() => setOpen((o) => !o)}
        className={`hidden min-[1360px]:flex ${SQUARE} ${
          demoOn || open ? SQUARE_ACTIVE : SQUARE_IDLE
        }`}
      >
        <FlaskConical size={16} className={demoOn ? "text-[#4ade80]" : ""} />
      </button>
      <TopBarMenuPortal
        anchor={anchor}
        open={open}
        onClose={() => setOpen(false)}
        align="right"
        width={260}
      >
        <div
          role="dialog"
          aria-label="Demo content"
          className="rounded-xl border border-[#232723] bg-[#151815] p-3 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] font-bold text-white">Demo content</span>
            <BetaDemoSwitch on={demoOn} />
          </div>
          <p className="mt-1.5 text-[11.5px] leading-snug text-[#8b938b]">
            Shows demo content across the app — DMs, posts, boards, rooms. Only you see it. Reloads the page.
          </p>
        </div>
      </TopBarMenuPortal>
    </>
  );
}

export function BetaHeaderControls({
  variant,
}: {
  variant: "desktop" | "mobile";
}) {
  const controls = useBetaControls();
  const padOpen = useFeedbackPadOpen();
  const notes = useFeedbackNotes();
  if (!controls) return null;
  const { demoOn } = controls;
  const count = notes.length;
  const notesTitle = `Feedback notes${count ? ` · ${count}` : ""} (Alt+Shift+N)`;
  const padTitle = `${notesTitle}${demoOn ? " · demo content on" : ""}`;

  if (variant === "mobile") {
    // Matches MobileTopBar's own squares. One button: the pad's header
    // carries the demo switch, so a 375px bar spends 40px, not 80.
    return (
      <button
        type="button"
        aria-label="Feedback notes"
        aria-expanded={padOpen}
        title={padTitle}
        onClick={toggleFeedbackPad}
        className={`relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl transition hover:bg-ink-700 hover:text-white lg:hidden ${
          demoOn || padOpen ? "text-[#4ade80]" : "text-ink-200"
        }`}
      >
        <FlaskConical size={20} />
        <CountBadge count={count} />
      </button>
    );
  }

  // `hidden lg:flex`: TradeViewV2 mounts its own SigmaTopBar on mobile too,
  // where MobileTopBar already carries the mobile control.
  return (
    <div className="hidden items-stretch gap-2 lg:flex">
      {/* ≥1240px: two squares. */}
      <DemoMenuButton demoOn={demoOn} />
      <button
        type="button"
        aria-label="Feedback notes"
        aria-expanded={padOpen}
        title={notesTitle}
        onClick={toggleFeedbackPad}
        className={`hidden min-[1360px]:flex ${SQUARE} ${
          padOpen ? SQUARE_ACTIVE : SQUARE_IDLE
        }`}
      >
        <NotebookPen size={16} />
        <CountBadge count={count} />
      </button>
      {/* <1240px: ONE square that opens the pad, whose header carries the
          demo switch. Above lg this bar cannot scroll, so overflow becomes a
          page-wide horizontal scroll; with the nav rail pinned open and the
          minimized bubble present, two squares do not fit at 1024-1359px.
          Same tier boundary Go Live's label already uses. */}
      <button
        type="button"
        aria-label="Feedback notes"
        aria-expanded={padOpen}
        title={padTitle}
        onClick={toggleFeedbackPad}
        className={`flex min-[1360px]:hidden ${SQUARE} ${
          demoOn || padOpen ? SQUARE_ACTIVE : SQUARE_IDLE
        }`}
      >
        {/* This square opens the notes pad (whose header carries the demo
            switch), so it shows the notes icon; green means demo is ON. */}
        <NotebookPen size={16} className={demoOn ? "text-[#4ade80]" : ""} />
        <CountBadge count={count} />
      </button>
    </div>
  );
}

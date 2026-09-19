"use client";

// VaultFitStage — scale-to-fit for the Vault tab of the Diamond Marketplace.
//
// FOUNDER ASK (2026-08-10): "shrink the proportions of the elements dynamically
// so everything fits within the 1440x790 viewport without scrolling or changing
// the layout. Keep the exact same design and spacing, just scale all the
// proportions together so it fits."
//
// So this is ONE UNIFORM `transform: scale(s)` over the whole vault composition
// — the SAME idiom LiveRoomController uses for the dock surface, deliberately
// copied rather than reinvented. Nothing inside reflows: no smaller font
// utilities, no tighter padding, no dropped rows. Every element and every gap
// keeps its authored size *relative to the others*; the whole picture is simply
// drawn smaller.
//
// GEOMETRY
//   authoredH = the composition's natural LAYOUT height (measured, never
//               hardcoded — a ResizeObserver on the stage, re-run on resize)
//   availH    = innerHeight - frameTop - COLUMN_PAD_B
//   s         = min(1, availW/authoredW, availH/authoredH)
//   frameH    = ceil(authoredH * s)      ← what the page actually reserves
//
// The `availW / authoredW` term of the live room's formula is identically 1
// here and is therefore omitted: the live room authors a FIXED 520/550-wide
// room, whereas the vault is fluid — it lays out at whatever width the column
// gives it, so its authored width IS the available width. Height is the only
// binding axis (measured at 1440x790: 740 authored against 602 available).
//
// ⚠️ s IS CLAMPED TO 1. A tall window must never ENLARGE the page.
//
// ⚠️ THE `s < 1` GUARD IS LOAD-BEARING — this is the exact trap documented in
//    LiveRoomController's scale stage. An IDENTITY transform is still a
//    transform: it makes the element the containing block for every
//    `position: fixed` descendant, so modal backdrops, dropdown scrims and the
//    vault's own portal-free fixed UI would silently anchor to this box instead
//    of the viewport. When s === 1 we emit NO style at all.
//
// THE GUTTER DECISION — centre, don't re-author wider.
//   Scaling by height also shrinks the painted WIDTH (1378 -> ~1121 at
//   1440x790), which leaves side gutters. The live room's answer on its binding
//   axis is to author the stage bigger (stage = avail / s) so the painted size
//   still fills; inverted onto the width axis that would mean laying the vault
//   out at availW/s ≈ 1694px. We deliberately do NOT do that here, because the
//   vault's grid is fluid with CAPPED rails
//   (`minmax(216px,380px)_minmax(336px,1fr)_minmax(236px,400px)`): at 1694 the
//   two rails are already pinned at their 380/400 maxima, so every one of those
//   extra ~316px lands in the centre chamber alone. The rail:chamber ratio would
//   change — which is precisely the "changing the layout / altering the design"
//   the instruction rules out.
//   So: `transformOrigin: "top center"` — the composition is scaled about its
//   own horizontal centre, giving SYMMETRIC gutters (~128px a side at
//   1440x790). That is smaller than the gutter this very page already shows at
//   >=1920 from its own `max-w-[1600px]` cap (160px a side), so it reads as the
//   page's native centred column, not as a lopsided gap.
//
// PORTALS ARE UNAFFECTED. The row popovers (DiamondProfileCard,
// DiamondActionsMenu) and every modal here render through createPortal to
// <body> with `position: fixed`, so they live OUTSIDE this subtree and are
// drawn at 1:1. They position from `trigger.getBoundingClientRect()`, which
// already returns POST-transform viewport coordinates — so they anchor to where
// the row is PAINTED, which is what we want. (Verified in-browser at 1440x790.)
//
// SCOPE. Only the /diamonds Vault tab mounts this. DiamondVault's `compact`
// path (the Live Room DEX drawer, via DecksDrawer) never passes through here
// and is byte-for-byte unaffected.
//
// ⚠️ COINCIDENCE TRAP — READ BEFORE "FIXING" THE TAB STRIP HERE.
// The gutter above measures 128.50px a side at 1440x790. The Diamond
// Marketplace also had a bug where selecting Vault slid the TAB STRIP 129.00px
// sideways. Those two numbers are unrelated, and the resemblance sent one
// diagnosis straight at this file. A transform CANNOT move an out-of-subtree
// sibling: the tab strip has always been mounted OUTSIDE this stage (see
// DiamondsView — the stage wraps only DiamondLeaderboard + DiamondVault), and
// this stage contributed exactly 0px of the strip's 126px primary term. That
// term was the header row's own `justify-center` re-centring when the 240px
// search box unmounts on the Vault tab; it is fixed in DiamondsView by
// reserving the slot. The stage DID own 3px of it, indirectly and legitimately:
// removing the page scroll removes the 6px scrollbar, which widens the centred
// column by 6px and moves its midpoint by 3. That is fixed in DiamondsView too,
// by reserving the scrollbar gutter for the route — NOT by weakening the fit.
// If the strip ever moves again, measure the header row's cluster width and the
// scrollbar, not the scale.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

/** MainColumn's own bottom padding (`lg:pb-6`), which the marketplace preview
 *  host mirrors with `pb-6`. Reserved so the fitted composition stops where the
 *  page's padding starts instead of butting against the viewport edge. */
const COLUMN_PAD_B = 24;

/** Below `lg` the vault collapses to the single chamber column (both side
 *  bubbles are `lg:`-only) and the page is MEANT to scroll — squeezing a phone's
 *  tall single column into 790px would shrink it to nothing. Scale-to-fit is a
 *  desktop affordance only; matches the vault grid's own `lg:` breakpoint. */
const FIT_MIN_W = 1024;

/** Anti-degenerate floor, same reason (and same value) as LiveRoomController's:
 *  mid-transition a column can measure a transient sliver, and an unclamped
 *  ratio going to ~0 (or negative) paints a mirrored frame for a tick. */
const MIN_SCALE = 0.05;

/** Re-commit threshold. The scan animation resizes the chamber continuously, so
 *  an unguarded ResizeObserver would re-render the whole vault every frame. */
const SCALE_EPSILON = 0.001;

export function VaultFitStage({ children }: { children: ReactNode }) {
  // frame = the in-flow box the PAGE sees. It is never transformed, so its own
  // top is a trustworthy measurement anchor, and its height is what removes the
  // page scroll.
  const frameRef = useRef<HTMLDivElement | null>(null);
  // stage = the transformed box. Its `offsetHeight` is the LAYOUT height and is
  // deliberately transform-independent, which is what makes the measurement
  // stable instead of circular (getBoundingClientRect here would already be
  // scaled and the scale would chase its own tail).
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<{ s: number; h: number } | null>(null);

  const measure = useCallback(() => {
    const frame = frameRef.current;
    const stage = stageRef.current;
    if (!frame || !stage) return;

    if (window.innerWidth < FIT_MIN_W) {
      setFit((prev) => (prev === null ? prev : null));
      return;
    }

    const authoredH = stage.offsetHeight;
    if (authoredH <= 0) return;

    // Viewport-relative top of the frame with every scroll offset added back,
    // so the number means the same thing before the fit (page still scrolled)
    // and after it (page pinned at the top). Cheap: the chain is a handful of
    // block wrappers.
    let scrolled = window.scrollY;
    for (
      let el: HTMLElement | null = frame.parentElement;
      el && el !== document.body && el !== document.documentElement;
      el = el.parentElement
    ) {
      scrolled += el.scrollTop;
    }
    const frameTop = frame.getBoundingClientRect().top + scrolled;

    // Floor to a whole pixel BEFORE dividing: it guarantees authoredH * s never
    // lands a sub-pixel past the viewport and re-arms the scrollbar we just
    // removed.
    const availH = Math.floor(window.innerHeight - frameTop - COLUMN_PAD_B);
    if (availH <= 0) return;

    const raw = Math.min(1, availH / authoredH);
    // Round DOWN to 4dp for the same sub-pixel reason.
    const s =
      raw >= 1 ? 1 : Math.max(MIN_SCALE, Math.floor(raw * 1e4) / 1e4);

    setFit((prev) => {
      if (s >= 1) return prev === null ? prev : null;
      const h = Math.ceil(authoredH * s);
      if (prev && Math.abs(prev.s - s) < SCALE_EPSILON && prev.h === h) {
        return prev;
      }
      return { s, h };
    });
  }, []);

  // Layout effect: commit the fit before the browser paints, so the overflowing
  // unscaled composition is never shown even for one frame.
  useLayoutEffect(measure, [measure]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    // DYNAMIC, not a hardcoded ratio: the composition's height is data-driven
    // (reveal rows, scan phase, badge-tiered price line), so it is re-measured
    // whenever the content resizes and whenever the viewport does.
    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  return (
    <div
      ref={frameRef}
      // The frame takes the PAINTED height. A transform does not change layout,
      // so without this the stage's full unscaled height would still be
      // reserved and the page would scroll exactly as much as before. Left
      // `overflow: visible` on purpose — the leaderboard pills lift on hover and
      // nothing here needs clipping.
      style={fit ? { height: fit.h } : undefined}
    >
      <div
        ref={stageRef}
        className="space-y-5"
        // NO transform when it already fits — see the containing-block warning
        // at the top of this file.
        style={
          fit
            ? { transform: `scale(${fit.s})`, transformOrigin: "top center" }
            : undefined
        }
      >
        {children}
      </div>
    </div>
  );
}

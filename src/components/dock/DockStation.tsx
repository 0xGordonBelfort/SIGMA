"use client";

// Docking Station — the 520px right column on dock pages (/feed, /profile,
// /notifications, /clips — see DOCK_PAGE_PREFIXES).
//
// ONE VIEW AT A TIME (founder 2026-10-06). The dock used to stack 1–6
// modules with ＋ / ∧ / ∨ / ✕ chrome on every panel; the column is too
// narrow for a stack, so it now shows exactly one view and the only control
// is the picker. What went with the stack:
//
//   • the ＋ add button and its library menu — the picker IS the library;
//   • the ∧ ∨ reorder and ✕ remove controls — there is nothing to order,
//     and the Max orb already retracts and extends the whole dock;
//   • the "Dock" label — the column is self-evidently the docking station,
//     so the strip says what you are LOOKING AT instead: the view's name,
//     and clicking it opens the picker;
//   • the panel's own title bar — it would have said the name twice;
//   • the "your dock is empty" placeholder — a single view can't be empty.
//
// Config lifecycle:
//   • Mount  — render the page's default view immediately (profiles start
//              on Swaps, everywhere else on the feed-shaped default), then
//              GET /api/me/dock and swap in the saved one. A 401 (anonymous
//              viewer) keeps the default and disables persistence — picking
//              a view still works for the session.
//   • Picks  — applied optimistically, then PUT as a one-entry stack (the
//              route's shape is unchanged). A failed PUT reverts, with a
//              latest-pick-wins guard so a stale failure can't clobber a
//              newer one.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Check, ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { DOCK_MODULES } from "@/components/dock/modules";
import type { DockModuleDef, DockModuleId } from "@/components/dock/modules";
import { DockDensityContext } from "@/components/dock/modules/DockCueBands";
import { useDockUx } from "@/components/dock/DockUxContext";
import { DockStripControlsProvider } from "@/components/dock/DockStripControlsContext";
import { DockSurfaceRail } from "@/components/dock/surfaces/DockSurfaceRail";
// Re-exported from the registry as a next/dynamic wrapper — see the note
// there. Importing the real module here instead would have pulled the whole
// clip reel (105 KB) back into every dock page's bundle for a takeover that
// only exists once the user has picked Clips.
import { ClipsModule } from "@/components/dock/modules";
import {
  defaultDockModulesFor,
  hasPinnedDockDefault,
  isDockModuleId,
} from "./constants";

export function DockStation() {
  // The dock's default is PER PAGE: profiles start on Swaps, everywhere else
  // on the feed-shaped default (constants.ts). A SAVED view still wins on
  // every page — see the GET below.
  const pathname = usePathname() ?? "";
  // Safe without a Suspense boundary: AppShell mounts this with ssr:false, so
  // it never participates in a prerender.
  const sp = useSearchParams();
  const previewView = sp?.get("view") ?? null;
  // /diamonds' active tab — the dock's default follows it.
  const tabParam = sp?.get("tab") ?? null;
  const pageDefault = defaultDockModulesFor(pathname, previewView, tabParam)[0];
  const [view, setView] = useState<DockModuleId>(pageDefault);
  // ⚠️ FOLLOW A CHANGED PAGE DEFAULT, AND DO IT WITH setView — NEVER pick().
  // pick() sets `dirty` and PUTs to /api/me/dock, so routing a tab switch
  // through it would overwrite the viewer's SAVED layout in the database on
  // every click. This is a page default changing under a navigation, not a
  // choice the viewer made, so nothing is persisted.
  //
  // Guarded on the default actually CHANGING (not on every render), so a
  // viewer who picks another module while on the Collections tab keeps it —
  // the effect only fires when they move to a tab with a different default.
  // Held in a ref because the GET effect below is mount-only: it must read
  // the CURRENT value without re-firing the fetch on every tab change.
  const pinnedDefault = hasPinnedDockDefault(pathname, previewView, tabParam);
  const pinnedDefaultRef = useRef(pinnedDefault);
  pinnedDefaultRef.current = pinnedDefault;
  const lastPageDefault = useRef(pageDefault);
  useEffect(() => {
    if (lastPageDefault.current === pageDefault) return;
    lastPageDefault.current = pageDefault;
    setView(pageDefault);
  }, [pageDefault]);
  // Flipped on once GET /api/me/dock succeeds — anonymous viewers (401) and
  // network failures keep picks session-local instead of PUTting.
  const canPersist = useRef(false);
  // True after the viewer's first pick — a slow GET must not clobber a view
  // they already switched to.
  const dirty = useRef(false);
  // Monotonic PUT counter — only the latest in-flight PUT may revert.
  const putSeq = useRef(0);
  // What the current view has published into the strip (its own control, on
  // the name's eye line). Null for every view that publishes nothing.
  const [stripControls, setStripControlsState] = useState<ReactNode | null>(null);
  // Stable identity: modules set this from an effect, so a new function each
  // render would loop them.
  const setStripControls = useCallback(
    (node: ReactNode | null) => setStripControlsState(node),
    []
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/me/dock");
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          modules?: unknown;
          saved?: boolean;
        };
        if (cancelled) return;
        canPersist.current = true;
        // `saved: false` means nobody has chosen — the route is just echoing
        // the app-wide default, which must NOT overwrite a page that has a
        // default of its own (profiles). Only a view the viewer actually
        // saved replaces what this page started on.
        if (data.saved === false) return;
        // ⚠️ THE MARKETPLACE CARVE-OUT. On the collections surfaces the page
        // default outranks a saved stack, because "Collections selected
        // inside it — not live tokens" (founder 2026-10-11) is otherwise
        // unachievable for anyone who has ever picked a module anywhere else
        // in the app — which is everyone whose dock has been used.
        //
        // This suppresses the ARRIVAL override only, and nothing else: the
        // effect is mount-only and pick() never reads it, so a viewer who
        // chooses another module while on the tab keeps it for the session.
        // Nothing is written to /api/me/dock on either path.
        if (pinnedDefaultRef.current) return;
        if (dirty.current) return;
        const saved = Array.isArray(data.modules)
          ? data.modules.filter(isDockModuleId)
          : [];
        // A stack saved before the one-view change keeps its first entry.
        if (saved.length > 0) setView(saved[0]);
      } catch {
        // The default stays up; persistence stays off.
      }
    })();
  }, []);

  function pick(next: DockModuleId) {
    const prev = view;
    if (next === prev) return;
    dirty.current = true;
    setView(next);
    if (!canPersist.current) return;
    const seq = ++putSeq.current;
    const revert = () => {
      if (putSeq.current === seq) setView(prev);
    };
    fetch("/api/me/dock", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ modules: [next] }),
    })
      .then((res) => {
        if (!res.ok) revert();
      })
      .catch(revert);
  }

  // Page-requested suppression (founder 2026-08-24): the Terminal's
  // Predictions tab hides the dock's own Predictions view so the same
  // content never shows twice side-by-side. Render-time only — the saved
  // view (and the PUT above) never sees this, so leaving the page brings it
  // straight back.
  const { hiddenDockModules } = useDockUx();
  const hidden = hiddenDockModules.includes(view);
  const resolvedId = hidden
    ? DOCK_MODULES.find(
        (m) => m.id !== view && !hiddenDockModules.includes(m.id)
      )?.id ?? view
    : view;
  const def =
    DOCK_MODULES.find((m) => m.id === resolvedId) ??
    DOCK_MODULES.find((m) => m.id === pageDefault) ??
    DOCK_MODULES[0];

  // ── CLIPS TAKEOVER ────────────────────────────────────────────
  // Clips gets the ENTIRE column, TikTok-style: no strip, no panel plate,
  // no chrome at all except one floating ✕ overlaid on the video (the reel
  // modal's treatment). That ✕ is not the panel control this round removed —
  // it is the only way out of a full-bleed takeover, and it returns the dock
  // to the page's own default view.
  if (def.id === "clips") {
    return (
      <div
        // FULL-BLEED (the takeover's stated intent): -m-3 swallows the dock
        // shell's p-3 so the reel owns the whole 520-wide column edge to
        // edge — the same escape GoLiveDockView does with -mx-3. The shell
        // draws the border, so this box draws none; rounded-[15px] hugs the
        // shell's 24px corner from inside its 1px border.
        className="relative -m-3 rounded-[15px] bg-black overflow-hidden"
        style={{ height: "min(908px, calc(100vh - 94px))" }}
      >
        <button
          type="button"
          aria-label="Leave clips"
          title="Leave clips"
          onClick={() => pick(pageDefault === "clips" ? "live-tokens" : pageDefault)}
          className="absolute top-3 right-3 z-50 h-9 w-9 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
        >
          <X className="h-4 w-4" />
        </button>
        <ClipsModule fill />
      </div>
    );
  }

  const View = def.Component;
  return (
    // One view ⇒ the cue-card modules always run at their single-module
    // density (the ≥2 snap-band packing has nothing to pack against).
    <DockDensityContext.Provider value={{ moduleCount: 1 }}>
      <DockStripControlsProvider value={setStripControls}>
        <div className="flex flex-col gap-2">
          {/* THE SURFACE RAIL (2026-11-10, design note
              docs/dock-marketplace-pass-2026-11-10.md §1.3): summons any
              docked trading surface — token, thesis market, NFT — from a
              cold session. Renders nothing outside the DockSurfaceDriver. */}
          <DockSurfaceRail surface={null} variant="station" />
          {/* THE STRIP — the view name, and on the SAME EYE LINE whatever
              control the current view publishes (founder 2026-10-06: the
              swaps filter belongs up here, not in the panel).

              ⚠️ ALIGNMENT IS THE MODULE'S, NOT THE DOCK'S, and deliberately
              so. The founder wanted the swaps Buys/Sells pair "just to the
              right of the name" (2026-10-06) and the newer bucket/leaderboard
              selectors "in the top right" (2026-10-09). One flex row serves
              both without a prop: a published node that sets `ml-auto` parks
              itself at the right edge, one that does not stays beside the
              name. DockStripSelect (modules/DockListRow.tsx) carries the
              `ml-auto`; SwapsModule's pair does not, and is untouched. */}
          <div className="flex items-center gap-3 px-1">
            <DockViewMenu current={def} onPick={pick} />
            {stripControls}
          </div>

          {/* PLATELESS views (swaps) run flush: no border, no rounded box,
              no backdrop — just their own flat tone bled to the shell's
              inner edges. Every other view keeps the panel plate. */}
          {def.plate === false ? (
            <div className="-mx-3 overflow-hidden">
              <View />
            </div>
          ) : (
            <section className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
              <View />
            </section>
          )}
        </div>
      </DockStripControlsProvider>
    </DockDensityContext.Provider>
  );
}

/* ── Chrome ────────────────────────────────────────────────────── */

/** The dock's one control: the current view's name, and the picker behind
 *  it. Sits where the "Dock" label used to. */
function DockViewMenu({
  current,
  onPick,
}: {
  current: DockModuleDef;
  onPick: (id: DockModuleId) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative flex min-w-0 items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Switch view"
        className="flex min-w-0 items-center gap-2 rounded-lg py-1 pr-1.5 text-left transition hover:opacity-80"
      >
        {current.icon && (
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-green-400/50 bg-green-400/10 text-green-400">
            {current.icon}
          </span>
        )}
        {/* A touch larger and fully white (founder 2026-10-06): it names
            what you are looking at, so it carries the line. */}
        <h2 className="text-[12px] uppercase font-extrabold tracking-wider text-white truncate">
          {current.title}
        </h2>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 shrink-0 text-ink-400 transition-transform",
            open && "rotate-180"
          )}
        />
      </button>
      {open && (
        <>
          {/* Click-away beneath the menu. */}
          <button
            type="button"
            aria-label="Close view menu"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[90] cursor-default"
          />
          <div
            role="menu"
            // SCROLLS, because the list outgrew the viewport. The registry was
            // nine views and is now thirteen (founder 2026-10-09 added
            // Terminal, Leaderboards, 404s and Top Gainers); at ~36px a row
            // the menu would run past the bottom of a laptop screen with its
            // last entries unreachable. Capped at 60vh and scrolled internally
            // rather than paginated — the list is short enough to flick
            // through and long enough to need the room.
            className="absolute left-0 top-full z-[100] mt-1.5 max-h-[60vh] w-56 overflow-y-auto overscroll-contain rounded-xl border border-ink-700 bg-ink-900 shadow-2xl"
          >
            {DOCK_MODULES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="menuitemradio"
                aria-checked={m.id === current.id}
                onClick={() => {
                  onPick(m.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] font-bold transition-colors",
                  m.id === current.id
                    ? "bg-white/[0.06] text-white"
                    : "text-ink-300 hover:bg-white/[0.04] hover:text-white"
                )}
              >
                <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-green-400">
                  {m.icon}
                </span>
                {m.title}
                {m.id === current.id && (
                  <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-green-400" />
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

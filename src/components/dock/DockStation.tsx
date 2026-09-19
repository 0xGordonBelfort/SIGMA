"use client";

// Docking Station — the 520px right column on dock pages (/feed,
// /profile, /notifications, /clips — see DOCK_PAGE_PREFIXES). Renders
// the viewer's configured module stack (1–3 modules, ordered), each in
// a panel cloned from the DexPageRightRail chrome (rounded-2xl plate +
// ink-700 border + ink-900/60 backdrop) so the brand reads as one app.
//
// Config lifecycle:
//   • Mount   — render DEFAULT_DOCK_MODULES immediately, then GET
//               /api/me/dock and swap in the saved stack. A 401
//               (anonymous viewer) keeps the defaults and disables
//               persistence — edits still work locally for the session.
//   • Edits   — add / remove / reorder apply optimistically, then PUT
//               the full stack. A failed PUT reverts to the pre-edit
//               stack (latest-edit-wins guard so a stale failure can't
//               clobber a newer optimistic state).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { DOCK_MODULES } from "@/components/dock/modules";
import type { DockModuleId } from "@/components/dock/modules";
import { DockDensityContext } from "@/components/dock/modules/DockCueBands";
import { useDockUx } from "@/components/dock/DockUxContext";
// Re-exported from the registry as a next/dynamic wrapper — see the note
// there. Importing the real module here instead would have pulled the whole
// clip reel (105 KB) back into every dock page's bundle for a takeover that
// only exists once the user has docked Clips.
import { ClipsModule } from "@/components/dock/modules";
import {
  DEFAULT_DOCK_MODULES,
  MAX_DOCK_MODULES,
  isDockModuleId,
} from "./constants";

export function DockStation() {
  const [modules, setModules] = useState<DockModuleId[]>(DEFAULT_DOCK_MODULES);
  // Flipped on once GET /api/me/dock succeeds — anonymous viewers (401)
  // and network failures keep edits session-local instead of PUTting.
  const canPersist = useRef(false);
  // True after the viewer's first edit — a slow GET response must not
  // clobber a stack the user already started rearranging.
  const dirty = useRef(false);
  // Monotonic PUT counter — only the latest in-flight PUT may revert.
  const putSeq = useRef(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/me/dock");
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { modules?: unknown };
        if (cancelled) return;
        canPersist.current = true;
        if (Array.isArray(data.modules) && !dirty.current) {
          setModules(data.modules.filter(isDockModuleId));
        }
      } catch {
        // Defaults stay up; persistence stays off.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function apply(next: DockModuleId[]) {
    const prev = modules;
    dirty.current = true;
    setModules(next);
    if (!canPersist.current) return;
    const seq = ++putSeq.current;
    const revert = () => {
      if (putSeq.current === seq) setModules(prev);
    };
    fetch("/api/me/dock", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ modules: next }),
    })
      .then((res) => {
        if (!res.ok) revert();
      })
      .catch(revert);
  }

  function add(id: DockModuleId) {
    if (modules.includes(id) || modules.length >= MAX_DOCK_MODULES) return;
    apply([...modules, id]);
  }

  function remove(id: DockModuleId) {
    apply(modules.filter((m) => m !== id));
  }

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= modules.length) return;
    const next = [...modules];
    [next[index], next[target]] = [next[target], next[index]];
    apply(next);
  }

  // Page-requested suppression (founder 2026-08-24): the Terminal's
  // Predictions tab hides the dock's own Predictions module so the same
  // content never shows twice side-by-side. Render-time only — the
  // saved stack (and the PUT below) never see this filter, so leaving
  // the page brings the module straight back.
  const { hiddenDockModules } = useDockUx();

  // Resolve ids → defs, dropping anything the modules registry no
  // longer exports (stale stored id) and anything the current page
  // asked to hide.
  const docked = modules.flatMap((id) => {
    if (hiddenDockModules.includes(id)) return [];
    const def = DOCK_MODULES.find((m) => m.id === id);
    return def ? [def] : [];
  });

  // ── CLIPS TAKEOVER ────────────────────────────────────────────
  // Docking Clips gives it the ENTIRE column, TikTok-style: no Dock
  // header, no panel plates, no title bar or move/remove controls,
  // and every other docked module hidden until Clips is undocked
  // (they stay in the saved stack — removing Clips brings them
  // straight back). The only chrome is one floating ✕ overlaid on
  // the video (same treatment as the reel modal's close button) —
  // without it there would be no way out of the takeover.
  if (docked.some((d) => d.id === "clips")) {
    return (
      <div
        // FULL-BLEED (the takeover's stated intent): -m-3 swallows the dock
        // shell's p-3 so the reel owns the whole 520-wide column edge to
        // edge — the same escape GoLiveDockView does with -mx-3. The shell
        // draws the border, so this box draws none (the old inner
        // rounded-2xl border read as a frame-in-frame with a 12px gutter);
        // rounded-[23px] hugs the shell's 24px corner from inside its 1px
        // border, and the height is the shell's INNER box (908/94 = 910/92
        // minus the border) rather than the padded 884/118 arithmetic.
        className="relative -m-3 rounded-[23px] bg-black overflow-hidden"
        style={{ height: "min(908px, calc(100vh - 94px))" }}
      >
        <button
          type="button"
          aria-label="Undock clips"
          title="Undock clips"
          onClick={() => remove("clips")}
          className="absolute top-3 right-3 z-50 h-9 w-9 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
        >
          <X className="h-4 w-4" />
        </button>
        <ClipsModule fill />
      </div>
    );
  }

  return (
    // Round 30 (item 1): the docked-module count reaches the cue-card
    // modules via context (they're content-only) — ≥2 modules flips them
    // into the 2-up snap-band density.
    <DockDensityContext.Provider value={{ moduleCount: docked.length }}>
    <div className="flex flex-col gap-3">
      {/* Round 33 (item 2): the ＋ moved to the dock's TOP-LEFT corner —
          the top-right spot now belongs to the Max orb floating in the
          header gap band, which retracts/extends the whole dock. */}
      <div className="flex items-center gap-2 px-1">
        <AddModuleButton docked={modules} onAdd={add} />
        <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-400">
          Dock
        </span>
      </div>

      {docked.map((def, i) => (
        <section
          key={def.id}
          className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden"
        >
          <header className="flex items-center justify-between gap-2 h-10 px-4 border-b border-ink-700/60">
            {/* Round 29 (ws6): icon tile + title — the locked module-panel
                chrome. */}
            <div className="flex min-w-0 items-center gap-2">
              {def.icon && (
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-green-400/50 bg-green-400/10 text-green-400">
                  {def.icon}
                </span>
              )}
              <h2 className="text-[10px] uppercase font-extrabold tracking-wider text-white/85 truncate">
                {def.title}
              </h2>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              <DockIconButton
                label="Move up"
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <ChevronUp className="h-4 w-4" />
              </DockIconButton>
              <DockIconButton
                label="Move down"
                disabled={i === docked.length - 1}
                onClick={() => move(i, 1)}
              >
                <ChevronDown className="h-4 w-4" />
              </DockIconButton>
              <DockIconButton label="Remove" onClick={() => remove(def.id)}>
                <X className="h-4 w-4" />
              </DockIconButton>
            </div>
          </header>
          <def.Component />
        </section>
      ))}

      {docked.length === 0 && (
        <div className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm px-4 py-10 text-center">
          <p className="text-sm font-bold text-white">Your dock is empty</p>
          <p className="mt-1 text-xs text-ink-400">
            Add a module with the + button above.
          </p>
        </div>
      )}
    </div>
    </DockDensityContext.Provider>
  );
}

/* ── Chrome bits ───────────────────────────────────────────────── */

function DockIconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "h-7 w-7 rounded-full inline-flex items-center justify-center text-ink-400 transition-colors",
        disabled
          ? "opacity-30 cursor-default"
          : "hover:text-white hover:bg-white/10"
      )}
    >
      {children}
    </button>
  );
}

function AddModuleButton({
  docked,
  onAdd,
}: {
  docked: DockModuleId[];
  onAdd: (id: DockModuleId) => void;
}) {
  // Round 34 (item 1): the dropdown is PORTALED to <body> — the
  // ItemActionsMenu recipe (fixed z-[210] + viewport clamp + flip-up),
  // left-anchored to the ＋. In-place absolute positioning left it
  // inside THREE nested clip contexts (the r33 retract tween's
  // overflow-hidden aside, the column's overflow-y-auto inner box, the
  // dock shell's own scroll area) AND under the tween wrapper's
  // transform, which turns `fixed` descendants into locally-positioned
  // ones — the click-away backdrop only covered the dock column. The
  // portal escapes all of it and renders above everything.
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const available = DOCK_MODULES.filter((m) => !docked.includes(m.id));
  const disabled = docked.length >= MAX_DOCK_MODULES || available.length === 0;

  function openMenu() {
    const el = triggerRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      setPos({ top: r.bottom + 6, left: r.left });
    }
    setOpen(true);
  }

  // Post-open measurement: clamp inside the viewport and flip up when the
  // list would spill past the bottom edge (ItemActionsMenu's recipe,
  // left-anchored for the dock's top-LEFT ＋).
  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!menu || !trigger) return;
    const mh = menu.offsetHeight;
    const mw = menu.offsetWidth;
    const r = trigger.getBoundingClientRect();
    let top = r.bottom + 6;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.left));
    setPos((p) => (p && p.top === top && p.left === left ? p : { top, left }));
  }, [open]);

  // Viewport-anchored (position:fixed) — close whenever the anchor could
  // move or the user dismisses: outside scroll, resize, Escape.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onScroll = (e: Event) => {
      if (
        menuRef.current &&
        e.target instanceof Node &&
        menuRef.current.contains(e.target)
      )
        return;
      close();
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Add module"
        title="Add module"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        className={cn(
          "h-8 w-8 rounded-full border border-ink-700 bg-ink-900/60 inline-flex items-center justify-center text-ink-300 transition-colors",
          disabled
            ? "opacity-30 cursor-default"
            : "hover:text-white hover:bg-white/10"
        )}
      >
        <Plus className="h-4 w-4" />
      </button>
      {mounted &&
        open &&
        !disabled &&
        pos &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[209]"
              onClick={() => setOpen(false)}
            />
            <div
              ref={menuRef}
              role="menu"
              aria-label="Add a dock module"
              className="fixed z-[210] w-56 p-1 rounded-2xl bg-ink-700 border border-ink-600 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
              style={{ top: pos.top, left: pos.left }}
            >
              {available.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onAdd(m.id);
                    setOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl text-sm font-semibold text-ink-200 hover:bg-white/10 hover:text-white transition-colors"
                >
                  {m.title}
                </button>
              ))}
            </div>
          </>,
          document.body
        )}
    </>
  );
}

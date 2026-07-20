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
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { DOCK_MODULES } from "@/components/dock/modules";
import type { DockModuleId } from "@/components/dock/modules";
import { DockDensityContext } from "@/components/dock/modules/DockCueBands";
import { ClipsModule } from "@/components/dock/modules/ClipsModule";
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

  // Resolve ids → defs, dropping anything the modules registry no
  // longer exports (stale stored id).
  const docked = modules.flatMap((id) => {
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
        className="relative rounded-2xl border border-ink-700 bg-black overflow-hidden"
        style={{ height: "calc(100dvh - 2rem)" }}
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
  const [open, setOpen] = useState(false);
  const available = DOCK_MODULES.filter((m) => !docked.includes(m.id));
  const disabled = docked.length >= MAX_DOCK_MODULES || available.length === 0;

  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Add module"
        title="Add module"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "h-8 w-8 rounded-full border border-ink-700 bg-ink-900/60 inline-flex items-center justify-center text-ink-300 transition-colors",
          disabled
            ? "opacity-30 cursor-default"
            : "hover:text-white hover:bg-white/10"
        )}
      >
        <Plus className="h-4 w-4" />
      </button>
      {open && !disabled && (
        <>
          {/* Click-away backdrop — same lightweight pattern the nav
              dropdowns use. */}
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          {/* Anchored LEFT since round 33 — the button lives in the
              dock's top-left corner now. */}
          <div className="absolute left-0 top-[calc(100%+6px)] z-50 w-56 p-1 rounded-2xl bg-ink-700 border border-ink-600 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
            {available.map((m) => (
              <button
                key={m.id}
                type="button"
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
        </>
      )}
    </div>
  );
}

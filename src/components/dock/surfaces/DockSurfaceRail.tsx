"use client";

// DockSurfaceRail — the 28px row that makes every docked trading surface
// reachable on demand (design note §1.3):
//
//   [▦ Dock] [Tokens] [Markets] [NFTs] (Pre-sales)          ‹ 3/20 ›
//
// Drawn in two places:
//   • as the FIRST ROW of a DockTakeoverFrame that was given `surface`
//     (variant "frame") — above the body, never over it, so the semi views
//     (which measure `[data-dock-frame]`) simply size to 28px less; and
//   • at the top of DockStation's module view (variant "station"), so a
//     cold session can summon any kind with nothing opened yet.
//
// Renders NOTHING outside a DockSurfaceDriver (the sub-1200px modal branch,
// the preview catalogues), so a frame used there is byte-for-byte unchanged.
//
// ⚠️ Colours are white/alpha and green literals, not ink-* tokens:
// TwoToneTheme repaints the ink scale with !important on every (app) route,
// which also flattens ink-token hover states.

import { useEffect, useRef } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Coins,
  Images,
  LayoutList,
  Target,
  TrendingUp,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  EMPTY_SURFACE_ID,
  KIND_LABEL,
  useDockCycler,
  type DockSurfaceKind,
  type DockSurfaceRef,
} from "./context";

const KIND_ICON: Record<DockSurfaceKind, typeof Coins> = {
  token: Coins,
  presale: TrendingUp,
  market: Target,
  nft: Images,
};

export function DockSurfaceRail({
  surface,
  onClose,
  variant,
}: {
  /** The surface this rail sits on; null on the module view. */
  surface: DockSurfaceRef | null;
  /** The surface's OWN close — what ▦ Dock and Esc call. */
  onClose?: () => void;
  variant: "frame" | "station";
}) {
  const cycler = useDockCycler();

  // Register with the driver while mounted. The close lives in a ref so an
  // owner that passes a fresh inline arrow every render does not re-register
  // (and re-render the driver) on each of its renders.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const register = cycler?.register;
  const kind = surface?.kind;
  const id = surface?.id;
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;
  useEffect(() => {
    if (!register || !surfaceRef.current) return;
    return register(surfaceRef.current, () => closeRef.current?.());
  }, [register, kind, id]);

  if (!cycler) return null;

  const activeKind = surface?.kind ?? null;
  const pos = surface && surface.id !== EMPTY_SURFACE_ID ? cycler.position(surface) : null;

  return (
    <div
      data-testid="dock-surface-rail"
      data-variant={variant}
      className={cn(
        "flex h-7 shrink-0 items-center gap-1",
        variant === "frame" ? "border-b border-white/[0.07] px-3" : "px-1"
      )}
    >
      <RailChip
        label="Dock"
        title="Back to the dock's view (Esc)"
        icon={LayoutList}
        active={activeKind === null}
        onClick={() => cycler.home()}
      />
      {cycler.kinds.map((k) => (
        <RailChip
          key={k}
          label={KIND_LABEL[k]}
          title={`${KIND_LABEL[k]} — { and } switch kinds`}
          icon={KIND_ICON[k]}
          active={activeKind === k}
          busy={cycler.busyKind === k}
          onClick={() => cycler.openKind(k)}
        />
      ))}
      {surface && surface.id !== EMPTY_SURFACE_ID && (
        <div className="ml-auto flex items-center gap-0.5">
          <StepButton dir={-1} onClick={() => cycler.step(-1)} />
          <span
            data-testid="dock-surface-position"
            className="min-w-[38px] text-center font-mono text-[10px] font-bold tabular-nums text-white/55"
          >
            {pos === null ? "…" : `${pos.index ?? "–"}/${pos.total}`}
          </span>
          <StepButton dir={1} onClick={() => cycler.step(1)} />
        </div>
      )}
    </div>
  );
}

function RailChip({
  label,
  title,
  icon: Icon,
  active,
  busy = false,
  onClick,
}: {
  label: string;
  title: string;
  icon: typeof Coins;
  active: boolean;
  busy?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      aria-busy={busy || undefined}
      className={cn(
        busy && "animate-pulse",
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10px] font-bold uppercase tracking-wider transition-colors",
        active
          ? "border-green-400/50 bg-green-400/10 text-green-400"
          : "border-transparent text-white/55 hover:bg-white/[0.06] hover:text-white"
      )}
    >
      <Icon size={12} />
      {label}
    </button>
  );
}

function StepButton({ dir, onClick }: { dir: 1 | -1; onClick: () => void }) {
  const Icon = dir === 1 ? ChevronRight : ChevronLeft;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={dir === 1 ? "Next" : "Previous"}
      title={dir === 1 ? "Next (])" : "Previous ([)"}
      className="inline-flex h-5 w-5 items-center justify-center rounded-md text-white/55 transition-colors hover:bg-white/[0.06] hover:text-white"
    >
      <Icon size={13} />
    </button>
  );
}

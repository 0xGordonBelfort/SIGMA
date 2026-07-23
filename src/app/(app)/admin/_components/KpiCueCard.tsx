"use client";

// KpiCueCard — the premium textured cue card used by the Founder
// Dashboard's KPI row + the Revenue card's three inner tiles.
//
// This needs to be a Client Component because it uses
// `onMouseEnter`/`onMouseLeave` to swap a multi-layer box-shadow
// on hover (Tailwind arbitrary-value classes don't cleanly carry
// comma-separated multi-shadows through pseudo-classes, so the JS
// approach gives us the richest premium-glow effect). React
// Server Components can't carry event handlers, so the moment
// the static-variant onMouseEnter handlers landed in v7 the
// parent server page started throwing on render — extracting the
// component here is the proper fix.
//
// Visual contract:
//   · linear-gradient body for material depth
//   · 1px inset top highlight ("rim light" — the strongest single
//     premium-glass tell)
//   · icon disc has its own gradient + inset highlight so it
//     reads as a small dimensional chip
//   · hover composites four signals at once: brighter border,
//     -3px translate, 1.015 scale-up, and a tone-tinted halo
//     shadow swap that lights the card off the canvas
//   · static (non-clickable) variant picks up the same lift +
//     halo so the entire row feels alive on sweep
//   · clickable variant adds an active scale-down + focus ring

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { CueCardMenu } from "@/components/cuecards/CueCardMenu";

export interface KpiCueCardProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  delta: string;
  tone?: "default" | "brand" | "live" | "muted";
  href?: string;
}

export function KpiCueCard({
  icon,
  label,
  value,
  delta,
  tone = "default",
  href,
}: KpiCueCardProps) {
  const isClickable = !!href;

  // Local house toast (bottom-center) so the ⋮ menu's placeholder
  // actions (Pin to Live Room / Video Overlay) have somewhere to land;
  // Post / Quote Post / Send via DM open their own modals internally.
  const [toast, setToast] = useState<ReactNode | null>(null);
  const [mounted, setMounted] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setMounted(true), []);
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );
  const showToast = (node: ReactNode) => {
    setToast(node);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  };
  const toastPortal =
    mounted && toast != null
      ? createPortal(
          <div
            className="pointer-events-none fixed inset-x-0 bottom-6 z-[600] flex justify-center px-4"
            role="status"
          >
            <div className="animate-sigma-fade-in flex max-w-[88vw] items-center gap-2 rounded-xl border border-ink-600 bg-ink-800 px-4 py-2.5 text-[12.5px] font-semibold text-white shadow-2xl">
              {toast}
            </div>
          </div>,
          document.body
        )
      : null;

  const accent =
    tone === "brand"
      ? "border-green-500/30"
      : tone === "live"
      ? "border-rose-500/30"
      : "border-ink-700/80";

  // Body gradient — top-to-bottom fade that reads as light
  // catching the upper edge.
  const bodyGradient =
    tone === "brand"
      ? "linear-gradient(180deg, rgba(74,222,128,0.07) 0%, rgba(74,222,128,0.015) 100%)"
      : tone === "live"
      ? "linear-gradient(180deg, rgba(244,63,94,0.07) 0%, rgba(244,63,94,0.015) 100%)"
      : "linear-gradient(180deg, rgba(255,255,255,0.035) 0%, rgba(255,255,255,0) 100%), rgba(0,0,0,0.30)";

  const iconAccent =
    tone === "brand"
      ? "from-green-500/25 to-green-500/[0.08] border-green-400/55 text-green-300"
      : tone === "live"
      ? "from-rose-500/25 to-rose-500/[0.08] border-rose-400/55 text-rose-300"
      : "from-ink-700/80 to-ink-800/40 border-ink-700/70 text-ink-300";

  const restingShadow =
    "0 1px 0 0 rgba(255,255,255,0.08) inset, 0 0 0 1px rgba(255,255,255,0.02) inset";
  // Hover halo — brand/live tones at 65% intensity + a 1px tinted
  // outer ring so the card's edge glows along with the diffused
  // halo.
  const hoverShadow =
    tone === "brand"
      ? "0 22px 52px -16px rgba(74, 222, 128, 0.65), 0 0 0 1px rgba(74, 222, 128, 0.20), 0 1px 0 0 rgba(255,255,255,0.14) inset, 0 0 0 1px rgba(255,255,255,0.05) inset"
      : tone === "live"
      ? "0 22px 52px -16px rgba(244, 63, 94, 0.65), 0 0 0 1px rgba(244, 63, 94, 0.20), 0 1px 0 0 rgba(255,255,255,0.14) inset, 0 0 0 1px rgba(255,255,255,0.05) inset"
      : "0 22px 52px -16px rgba(0, 0, 0, 0.90), 0 0 0 1px rgba(255,255,255,0.08), 0 1px 0 0 rgba(255,255,255,0.14) inset, 0 0 0 1px rgba(255,255,255,0.05) inset";

  const inner = (
    <>
      <div className="flex items-center justify-between gap-2 mb-4">
        <span
          className={cn(
            "h-10 w-10 rounded-full inline-flex items-center justify-center border shrink-0",
            "bg-gradient-to-br",
            "transition-colors duration-150",
            iconAccent
          )}
          aria-hidden
          style={{
            boxShadow:
              "0 1px 0 0 rgba(255,255,255,0.12) inset, 0 0 0 1px rgba(0,0,0,0.20) inset",
          }}
        >
          {icon}
        </span>
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={cn(
              "text-[10.5px] uppercase font-bold text-ink-300 truncate",
              "group-hover:text-white transition-colors duration-150"
            )}
            style={{ letterSpacing: "0.14em" }}
          >
            {label}
          </span>
          <CueCardMenu
            label={label}
            displayName={label}
            quotedLaunch={null}
            share={{
              title: label,
              subtitle: `${value}${delta ? ` · ${delta}` : ""}`,
              message: `${label}: ${value}${delta ? ` (${delta})` : ""}`,
            }}
            onToast={showToast}
          />
        </div>
      </div>
      <div
        className={cn(
          "text-[32px] font-extrabold text-white tabular-nums leading-none tracking-tight truncate",
          "group-hover:translate-y-[-1px] transition-transform duration-150"
        )}
      >
        {value}
      </div>
      <div
        className={cn(
          "text-[12px] font-semibold mt-2.5 truncate",
          tone === "brand"
            ? "text-green-300"
            : tone === "live"
            ? "text-rose-300"
            : tone === "muted"
            ? "text-ink-500"
            : "text-ink-300"
        )}
      >
        {delta}
      </div>
    </>
  );

  // 150ms ease-out across all transitions; hover compounds a -3px
  // translate + 1.015 scale + tone-tinted border lift. Clickable
  // variants also pick up a press scale + focus ring.
  const baseClasses = cn(
    "group relative rounded-2xl border p-6 overflow-hidden",
    "transition-all duration-150 ease-out will-change-transform",
    accent,
    "hover:-translate-y-[3px] hover:scale-[1.015]",
    isClickable
      ? cn(
          tone === "brand"
            ? "hover:border-green-500/60"
            : tone === "live"
            ? "hover:border-rose-500/60"
            : "hover:border-ink-500",
          "active:scale-[0.985] focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/40 cursor-pointer"
        )
      : cn(
          tone === "brand"
            ? "hover:border-green-500/55"
            : tone === "live"
            ? "hover:border-rose-500/55"
            : "hover:border-ink-600"
        )
  );

  const baseStyle = {
    background: bodyGradient,
    boxShadow: restingShadow,
  } as React.CSSProperties;

  if (isClickable && href) {
    return (
      <>
        <Link
          href={href}
          className={baseClasses}
          style={baseStyle}
          onMouseEnter={(e) => {
            (e.currentTarget as HTMLElement).style.boxShadow = hoverShadow;
          }}
          onMouseLeave={(e) => {
            (e.currentTarget as HTMLElement).style.boxShadow = restingShadow;
          }}
        >
          {inner}
        </Link>
        {toastPortal}
      </>
    );
  }

  return (
    <>
      <div
        className={baseClasses}
        style={baseStyle}
        onMouseEnter={(e) => {
          (e.currentTarget as HTMLElement).style.boxShadow = hoverShadow;
        }}
        onMouseLeave={(e) => {
          (e.currentTarget as HTMLElement).style.boxShadow = restingShadow;
        }}
      >
        {inner}
      </div>
      {toastPortal}
    </>
  );
}

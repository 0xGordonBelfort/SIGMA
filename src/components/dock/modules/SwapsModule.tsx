"use client";

// SwapsModule — the DEFAULT dock on profiles and on For You (founder
// 2026-10-06): swaps, newest at the top.
//
// WHOSE swaps is the pathname's business. On /profile/<handle> it is that
// account — your own trade history when the profile is yours. Anywhere else
// the dock has no subject but the viewer, so on the feed it is the signed-in
// account's own tape.
//
// SHAPE (FOMO's "All swaps" panel, 1:1): ONE FLAT TONE — the dock shell's
// own DOCK_SURFACE, which this view does NOT repaint (founder 2026-10-08:
// the dock has to read as the 404 Collections cards, and a second fill here
// is exactly what made it drift lighter). No bubbles,
// no rules, no rank numbers — four columns of data running down the whole
// column, and the rows are the panel. Nothing inside a row carries a fill of
// its own: the token art has no tile, and the action is coloured TEXT rather
// than a chip. Every row shares ONE column template with the header, so the
// four columns line up down the list instead of each row sizing its own.
//
// "Swaps" is the view name in the panel's top-left dropdown (DockStation
// renders it) — the default, with the other dock views switchable from the
// same menu. The only control in the panel body is the BUYS / SELLS toggle
// in the top right: all swaps is the resting state, no pill lit, and tapping
// the lit pill returns to it.
//
// DATA, and which of the two it is said plainly:
//
//   1. REAL — GET /api/portfolio/activity, the signed-in account's indexed
//      buys and sells, most recent first. That route resolves its subject
//      from the SESSION (lib/portfolio/owners.ts), never from a parameter,
//      so it can only ever answer for the viewer — which is why it is called
//      only when the profile being viewed IS the viewer's.
//   2. SAMPLE — a deterministic per-handle tape, for every OTHER profile and
//      whenever the real call is empty or unreachable, ONLY with the viewer's
//      demo switch on. It carried an amber "sample tape" banner until
//      2026-10-06; the founder cut it as noise, so the fallback is silent.
//      With the switch off there is no fallback: the panel says why it is
//      empty (no swaps yet, another account's history, signed out) or that
//      the read failed, with a retry. There is no route that reads another
//      account's swaps yet; when one lands, swap the fetch and delete
//      branch 2.

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { useDockStripControls } from "@/components/dock/DockStripControlsContext";
import { DEV_PREVIEW_HANDLE, demoSwapTape, type DemoSwapRow } from "@/lib/profile-demo";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { DockErrorBanner } from "./DockListRow";

/** Which side the panel is filtered to. `null` = all swaps, the default. */
type SideFilter = "buy" | "sell" | null;

/** Why the tape is empty when there is no sample to fall back on (the
 *  viewer's demo switch off). `null` = the rows are the answer. */
type EmptyReason = "none" | "other" | "signedOut" | "failed" | null;

/** Shape of the rows GET /api/portfolio/activity returns (ActivityVM). */
interface ActivityApiRow {
  id: string;
  kind: string;
  /** "Bought $WOJAK" / "Sold $WOJAK" — the only place the ticker travels;
   *  ActivityVM has no `ticker` field. */
  title?: string | null;
  amountLabel?: string | null;
  valueUsd?: number | null;
  at: string;
}

const MAX_ROWS = 40;

/** The ticker an activity row is about, read from its title ("Bought $X").
 *  Falls back to "TOKEN" — the same word the route uses for an unknown
 *  launch — rather than letting an undefined reach the render. */
function tickerOf(a: ActivityApiRow): string {
  const m = /\$(\S+)\s*$/.exec(a.title ?? "");
  return m ? m[1] : "TOKEN";
}

/** THE column template, shared by the header and every row so the four
 *  columns line up down the whole list. Token takes what is left, which puts
 *  Action around the middle of a 520px dock column; Amount and Time are
 *  fixed-width and right-aligned beside it. */
const COLS =
  "grid grid-cols-[minmax(0,1fr)_68px_104px_40px] items-center gap-x-3";

/** Whose swaps this column is about. A profile names its account; every
 *  other dock page (For You) means the viewer themselves. */
type Subject =
  | { kind: "profile"; handle: string }
  | { kind: "self" };

function subjectFromPath(
  pathname: string,
  previewView: string | null
): Subject {
  const m = /^\/profile\/([^/]+)/.exec(pathname);
  if (m) {
    return { kind: "profile", handle: decodeURIComponent(m[1]).toLowerCase() };
  }
  // The dev replica renders the real profile at its own path (404s in prod).
  if (pathname === "/preview" && previewView === "profile") {
    return { kind: "profile", handle: DEV_PREVIEW_HANDLE };
  }
  return { kind: "self" };
}

function usd(n: number): string {
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function SwapsModule() {
  const pathname = usePathname() ?? "";
  const previewView = useSearchParams()?.get("view") ?? null;
  const subject = subjectFromPath(pathname, previewView);
  const subjectKey =
    subject.kind === "profile" ? `profile:${subject.handle}` : "self";

  const demo = useDemoMode();
  const [rows, setRows] = useState<DemoSwapRow[] | null>(null);
  const [emptyReason, setEmptyReason] = useState<EmptyReason>(null);
  const [side, setSide] = useState<SideFilter>(null);
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(
    async (alive: () => boolean) => {
      const subj = subjectKey.startsWith("profile:")
        ? subjectKey.slice("profile:".length)
        : null;
      // The sample tape stands in only with the viewer's demo switch on;
      // off, the panel shows the real reason it has no rows.
      const fallback = (seed: string, why: Exclude<EmptyReason, null>) => {
        if (!alive()) return;
        const sample = demoSwapTape(seed, demo);
        setRows(sample);
        setEmptyReason(sample.length > 0 ? null : why);
      };
      try {
        // The activity route resolves its subject from the SESSION, never
        // from a parameter — so it is the right answer for the viewer's own
        // tape (the feed, and their own profile) and the wrong one for
        // anybody else's profile. Ask who the viewer is before trusting it.
        const meRes = await fetch("/api/me");
        if (!meRes.ok) {
          return fallback(
            subj ?? "sigma",
            meRes.status === 401 ? (subj !== null ? "other" : "signedOut") : "failed"
          );
        }
        const me = (await meRes.json()) as { user?: { username?: string } };
        const viewer = (me.user?.username ?? "").toLowerCase();
        // A profile that is not the viewer's has no route to read yet.
        if (subj !== null && subj !== viewer) return fallback(subj, "other");

        const res = await fetch("/api/portfolio/activity");
        if (!res.ok) return fallback(subj ?? (viewer || "sigma"), "failed");
        const json = (await res.json()) as { activity?: ActivityApiRow[] };
        const live: DemoSwapRow[] = (json.activity ?? [])
          .filter((a) => a.kind === "buy" || a.kind === "sell")
          .slice(0, MAX_ROWS)
          .map((a) => ({
            id: a.id,
            ticker: tickerOf(a),
            emoji: "",
            side: a.kind === "buy" ? "buy" : "sell",
            amountUsd: a.valueUsd ?? 0,
            ago: a.at,
          }));
        if (!alive()) return;
        if (live.length === 0) return fallback(subj ?? (viewer || "sigma"), "none");
        setRows(live);
        setEmptyReason(null);
      } catch {
        fallback(subj ?? "sigma", "failed");
      }
    },
    [subjectKey, demo]
  );

  useEffect(() => {
    let on = true;
    void load(() => on);
    return () => {
      on = false;
    };
  }, [load, attempt]);

  const retry = useCallback(() => {
    setRows(null);
    setEmptyReason(null);
    setAttempt((n) => n + 1);
  }, []);

  const shown = useMemo(
    () => (rows ?? []).filter((r) => (side ? r.side === side : true)),
    [rows, side]
  );

  // BUYS / SELLS lives in the DOCK STRIP, on the view name's eye line and
  // just to its right (founder 2026-10-06) — not in the panel. The module
  // owns the state; the dock owns the line it is drawn on.
  const setStripControls = useDockStripControls();
  useEffect(() => {
    setStripControls(
      <div className="flex items-center gap-1.5">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSide((cur) => (cur === s ? null : s))}
            aria-pressed={side === s}
            className={cn(
              "rounded-md border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide transition-colors",
              side === s
                ? "border-green-400/40 bg-green-400/10 text-green-300"
                : "border-transparent text-ink-400 hover:border-white/10 hover:text-ink-200"
            )}
          >
            {s === "buy" ? "Buys" : "Sells"}
          </button>
        ))}
      </div>
    );
    return () => setStripControls(null);
  }, [setStripControls, side]);

  if (rows !== null && rows.length === 0 && emptyReason === "failed") {
    return <DockErrorBanner text="Couldn't load swaps." onRetry={retry} />;
  }

  if (rows === null) {
    return (
      <div className="space-y-2 px-4 py-3 animate-pulse" aria-hidden>
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="h-2.5 w-20 rounded-full bg-ink-800" />
            <div className="ml-auto h-2.5 w-16 rounded-full bg-ink-800" />
          </div>
        ))}
      </div>
    );
  }

  return (
    // The dock shell's surface IS this panel's surface: the dock renders
    // this view plateless (plate:false in the registry), so there is no
    // border, no rounded box, no backdrop AND no fill of its own between
    // these rows and the column — the tape sits flush on DOCK_SURFACE. The
    // two-tone look is gone with the per-element fills (a tile behind the
    // art, a chip behind the action).
    <div data-testid="dock-swaps-module" className="pt-2">
      {/* Column header, then the tape. ONE template (COLS) for the header
          and every row — a per-row grid let each row size its own columns,
          which is what made Action / Amount / Time drift. Nothing is drawn
          between rows. */}
      <div
        className={cn(
          COLS,
          "px-4 pb-1 text-[10.5px] font-semibold uppercase tracking-wide text-ink-500"
        )}
      >
        <span>Token</span>
        <span>Action</span>
        <span className="text-right">Amount</span>
        <span className="text-right">Time</span>
      </div>

      {shown.length === 0 ? (
        <div className="px-4 py-10 text-center text-[12px] text-ink-400">
          {rows.length > 0
            ? `No ${side === "buy" ? "buys" : "sells"} on this account.`
            : emptyReason === "other"
              ? "Swap history for other accounts isn't available yet."
              : emptyReason === "signedOut"
                ? "Sign in to see your swaps."
                : "No swaps yet."}
        </div>
      ) : (
        <div className="pb-2">
          {shown.map((r) => (
            <div key={r.id} className={cn(COLS, "px-4 py-[7px]")}>
              <span className="flex min-w-0 items-center gap-2">
                {/* No tile, no ring — the art sits on the same flat tone as
                    everything else in the panel. */}
                <span className="w-5 shrink-0 text-center text-[14px] leading-none">
                  {r.emoji || (r.ticker ?? "?").slice(0, 1)}
                </span>
                <span className="truncate text-[12.5px] font-bold text-white">
                  {r.ticker}
                </span>
              </span>
              <span
                className={cn(
                  "text-[11px] font-extrabold uppercase tracking-wide",
                  r.side === "buy" ? "text-green-400" : "text-rose-400"
                )}
              >
                {r.side}
              </span>
              <span className="text-right text-[12.5px] font-bold tabular-nums text-white">
                {usd(r.amountUsd)}
              </span>
              <span className="text-right text-[11.5px] tabular-nums text-ink-400">
                {r.ago}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

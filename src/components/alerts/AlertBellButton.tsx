"use client";

// AlertBellButton — THE alert bell. Every bell in the app is this
// component (founder 2026-08-27), so arming from the trade view, the dock
// ticket or a token row all write the same Alert rows and all show up in
// the same Alerts panel.
//
// The popover PORTALS TO <body> at a fixed z-[210]. That is not a
// preference: every host this bell mounts in is a scroll region, and a
// scroll region clips an upward menu no matter what z-index it carries.
// The portal node is handed to the outside-click listener so clicking
// inside the menu doesn't dismiss it.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, Loader2, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatAlertCondition } from "@/lib/alerts/format";
import {
  createAlert,
  deleteAlert,
  useAlerts,
  type AlertDirection,
  type AlertMetric,
} from "./useAlerts";

const METRIC_LABEL: Record<AlertMetric, string> = {
  PRICE: "Price",
  MARKET_CAP: "Market cap",
  CHANGE_24H: "24h change",
};

/**
 * AlertAnchor — the alert menu, hosted by ANY trigger.
 *
 * A render prop rather than a fixed button because the bells in this app
 * are not all the same control: the trade view and the dock ticket render
 * HeaderGridIcon TILES, a token row wants a bare 14px bell. They must all
 * open the same menu and write the same rows, so the menu travels and the
 * trigger is whatever the host already had.
 */
export function AlertAnchor({
  subjectId,
  subjectLabel,
  children,
}: {
  /** Mint for a token. */
  subjectId: string;
  /** Ticker or name — denormalized onto the Alert so the row reads even
   *  if the subject later disappears. */
  subjectLabel: string;
  children: (api: { toggle: () => void; armed: number; open: boolean }) => React.ReactNode;
}) {
  const { alerts, unauthorized } = useAlerts();
  const mine = alerts.filter((a) => a.subjectId === subjectId);
  const armed = mine.filter((a) => a.status === "ARMED").length;

  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metric, setMetric] = useState<AlertMetric>("PRICE");
  const [direction, setDirection] = useState<AlertDirection>("ABOVE");
  const [threshold, setThreshold] = useState("");
  const [repeat, setRepeat] = useState(false);

  const btnRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Position against the trigger AFTER layout so the menu never paints at
  // 0,0 first. Fixed coordinates, so no ancestor transform can shift it.
  useLayoutEffect(() => {
    if (!open) return;
    // `display: contents` generates NO box, so the wrapper's own rect is
    // all zeros. Measure the real trigger element inside it.
    const el = (btnRef.current?.firstElementChild ?? btnRef.current) as
      | HTMLElement
      | null;
    if (!el) return;
    const place = () => {
      const r = el.getBoundingClientRect();
      const W = 248;
      const left = Math.max(8, Math.min(window.innerWidth - W - 8, r.left));
      // Prefer below; flip above when there isn't room.
      const below = r.bottom + 8;
      const top = below + 260 > window.innerHeight ? Math.max(8, r.top - 268) : below;
      setPos({ top, left });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const submit = useCallback(async () => {
    const n = Number(threshold);
    if (!Number.isFinite(n) || (metric !== "CHANGE_24H" && n <= 0)) {
      setError("Enter a number greater than zero.");
      return;
    }
    setBusy(true);
    setError(null);
    const id = await createAlert({
      subjectId,
      subjectLabel,
      metric,
      direction,
      threshold: n,
      repeat,
    });
    setBusy(false);
    if (!id) {
      setError("Couldn't save that alert.");
      return;
    }
    setThreshold("");
  }, [threshold, metric, direction, repeat, subjectId, subjectLabel]);

  return (
    <>
      {/* The trigger is wrapped rather than ref-forwarded so a host
          component that does not forward refs (HeaderGridIcon) can still
          anchor the menu. */}
      <span ref={btnRef} className="contents">
        {children({ toggle: () => setOpen((v) => !v), armed, open })}
      </span>

      {open &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="dialog"
            aria-label={`Alerts for ${subjectLabel}`}
            style={{ top: pos.top, left: pos.left, width: 248 }}
            className="animate-sigma-pop-in fixed z-[210] rounded-2xl border border-ink-700/70 bg-ink-900/95 p-3 shadow-2xl backdrop-blur-md"
          >
            <p className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-ink-400">
              Alert on {subjectLabel}
            </p>

            {unauthorized ? (
              <p className="text-[11.5px] leading-snug text-ink-400">
                Sign in to set alerts.
              </p>
            ) : (
              <>
                <div className="flex flex-col gap-2">
                  <select
                    value={metric}
                    onChange={(e) => setMetric(e.target.value as AlertMetric)}
                    className="rounded-lg border border-ink-700 bg-ink-900 px-2.5 py-2 text-[12px] text-white transition-colors focus:border-green-400/55 focus:outline-none"
                  >
                    {(Object.keys(METRIC_LABEL) as AlertMetric[]).map((m) => (
                      <option key={m} value={m}>
                        {METRIC_LABEL[m]}
                      </option>
                    ))}
                  </select>

                  <div className="flex gap-2">
                    <select
                      value={direction}
                      onChange={(e) => setDirection(e.target.value as AlertDirection)}
                      className="w-[86px] shrink-0 rounded-lg border border-ink-700 bg-ink-900 px-2 py-2 text-[12px] text-white transition-colors focus:border-green-400/55 focus:outline-none"
                    >
                      <option value="ABOVE">Above</option>
                      <option value="BELOW">Below</option>
                    </select>
                    <input
                      value={threshold}
                      onChange={(e) => setThreshold(e.target.value)}
                      inputMode="decimal"
                      placeholder={metric === "CHANGE_24H" ? "10" : "0.05"}
                      aria-label="Threshold"
                      className="min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-900 px-2.5 py-2 text-[12px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none"
                    />
                    <span className="grid w-5 shrink-0 place-items-center text-[12px] text-ink-500">
                      {metric === "CHANGE_24H" ? "%" : "$"}
                    </span>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-ink-300">
                    <input
                      type="checkbox"
                      checked={repeat}
                      onChange={(e) => setRepeat(e.target.checked)}
                      className="accent-green-500"
                    />
                    Keep watching after it fires
                  </label>

                  {error && (
                    <p className="text-[11px] leading-snug text-rose-400">{error}</p>
                  )}

                  <button
                    type="button"
                    onClick={() => void submit()}
                    disabled={busy}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-green-500 py-2 text-[12px] font-bold text-black transition hover:bg-green-400 disabled:bg-ink-700 disabled:text-ink-500"
                  >
                    {busy && <Loader2 size={12} className="animate-spin" />}
                    Set alert
                  </button>
                </div>

                {mine.length > 0 && (
                  <ul className="mt-3 flex flex-col gap-1 border-t border-ink-800 pt-2">
                    {mine.map((a) => (
                      <li
                        key={a.id}
                        className="flex items-center gap-2 text-[11px] text-ink-300"
                      >
                        <span
                          className={cn(
                            "h-1.5 w-1.5 shrink-0 rounded-full",
                            a.status === "ARMED"
                              ? "bg-green-400"
                              : a.status === "TRIGGERED"
                                ? "bg-amber-400"
                                : "bg-ink-600"
                          )}
                        />
                        {/* Was a bare `{a.threshold}` with no unit, so
                            "Price ≥ 0.05" and "24h change ≥ 10" rendered
                            identically in form. One shared formatter now
                            serves this list and AlertsPanel. */}
                        <span className="min-w-0 flex-1 truncate tabular-nums">
                          {formatAlertCondition(a)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void deleteAlert(a.id)}
                          aria-label="Delete alert"
                          className="shrink-0 text-ink-500 transition hover:text-rose-400"
                        >
                          <Trash2 size={12} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>,
          document.body
        )}
    </>
  );
}


/** The bare bell — a token row's trigger, and the default everywhere a
 *  host has no tile of its own. Built on AlertAnchor so it opens the very
 *  same menu the trade-view and dock tiles do. */
export function AlertBellButton({
  subjectId,
  subjectLabel,
  size = 14,
  className,
}: {
  subjectId: string;
  subjectLabel: string;
  size?: number;
  className?: string;
}) {
  return (
    <AlertAnchor subjectId={subjectId} subjectLabel={subjectLabel}>
      {({ toggle, armed, open }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={
            armed > 0
              ? `${armed} alert${armed === 1 ? "" : "s"} on ${subjectLabel}`
              : `Set an alert on ${subjectLabel}`
          }
          className={cn(
            "grid place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white",
            "focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
            armed > 0 && "text-green-400",
            className
          )}
        >
          <Bell size={size} fill={armed > 0 ? "currentColor" : "none"} />
        </button>
      )}
    </AlertAnchor>
  );
}

"use client";

// AlertsPanel — the one place every alert in the app shows up.
//
// It reads the SAME store the bells write (src/components/alerts/useAlerts),
// so an alert armed from the trade view or a dock ticket appears here
// without a reload, and muting it here un-fills that bell.
//
// The panel is deliberately honest about the engine's limits: an alert
// that the sweep has never looked at says so rather than implying it is
// being watched, because "armed" and "armed and actually being evaluated"
// are different states and only the second one protects anyone.
//
// ── WHERE IT IS MOUNTED NOW, AND WHAT THAT COST ──
// Until 2026-10-09 this was a top-level TAB of the centre dock with its own
// chip rail (All · Armed · Triggered). The founder's new rail makes Alerts a
// CHIP under Memes, so the panel renders inside a board that already owns the
// chip rail — and MemesPanel therefore passes `chip="all"` unconditionally.
// The consequence, stated rather than discovered: the Armed and Triggered
// cuts are not reachable from the centre column any more. The filter below is
// kept (the alert bell's own list and any future host can still ask for a
// cut) and the rows carry their own fired/muted/checked state inline, so the
// information is on screen even when the cut is not selectable here.

import { useMemo } from "react";
import { BellOff, BellRing, Loader2, RotateCw, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  deleteAlert,
  updateAlert,
  useAlerts,
  type AlertRow,
} from "@/components/alerts/useAlerts";
import { PanelEmpty, PanelNotice } from "./PanelShared";
import { formatAlertCondition } from "@/lib/alerts/format";

// Delegates to the shared formatter so this panel and the bell's armed list
// cannot drift apart again — they already had.
function condition(a: AlertRow): string {
  return formatAlertCondition(a);
}

function relative(iso: string | null): string {
  if (!iso) return "never";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function AlertsPanel({ chip }: { chip: string }) {
  const { alerts, loading, failed, loaded, unauthorized, refresh } = useAlerts();

  const view = useMemo(() => {
    if (chip === "armed") return alerts.filter((a) => a.status === "ARMED");
    if (chip === "triggered") return alerts.filter((a) => a.status === "TRIGGERED");
    return alerts;
  }, [alerts, chip]);

  if (!loaded && loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  if (unauthorized) {
    return (
      <PanelEmpty
        icon={<BellRing size={18} />}
        title="Sign in to use alerts"
        body="Alerts are tied to your account so they follow you across devices."
      />
    );
  }

  if (view.length === 0) {
    return (
      <PanelEmpty
        icon={<BellRing size={18} />}
        title={
          failed
            ? "Couldn't load alerts"
            : chip === "triggered"
              ? "Nothing has fired yet"
              : "No alerts set"
        }
        body={
          failed
            ? "The alerts service didn't answer."
            : "Tap the bell on any token to watch a price or market cap."
        }
        action={
          failed
            ? { label: "Retry", icon: <RotateCw size={13} />, onClick: refresh }
            : undefined
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-0.5 px-1.5 pb-2">
      {failed && <PanelNotice onRetry={refresh}>Couldn&rsquo;t refresh.</PanelNotice>}
      {view.map((a) => {
        const fired = a.status === "TRIGGERED";
        const muted = a.status === "DISABLED";
        return (
          <div
            key={a.id}
            className="flex items-center gap-2.5 rounded-lg px-2 py-2 transition-colors hover:bg-white/[0.05]"
          >
            <span
              aria-hidden
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                fired ? "bg-amber-400" : muted ? "bg-ink-600" : "bg-green-400"
              )}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[12px] font-bold leading-none text-white">
                {a.subjectLabel}
              </span>
              <span className="truncate text-[10.5px] leading-none text-ink-400 tabular-nums">
                {condition(a)}
                {a.repeat && !fired
                  ? a.triggeredAt
                    ? " · repeats once it clears"
                    : " · repeats"
                  : ""}
              </span>
            </span>

            <span className="shrink-0 text-right text-[10px] leading-tight text-ink-500 tabular-nums">
              {fired ? (
                <>
                  fired
                  <br />
                  {relative(a.triggeredAt)}
                </>
              ) : muted ? (
                "muted"
              ) : (
                <>
                  checked
                  <br />
                  {relative(a.lastCheckedAt)}
                </>
              )}
            </span>

            <span className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() =>
                  void updateAlert(a.id, {
                    status: a.status === "ARMED" ? "DISABLED" : "ARMED",
                  })
                }
                aria-label={a.status === "ARMED" ? "Mute alert" : "Re-arm alert"}
                className="grid h-6 w-6 place-items-center rounded-md text-ink-500 transition hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                {a.status === "ARMED" ? <BellOff size={12} /> : <BellRing size={12} />}
              </button>
              <button
                type="button"
                onClick={() => void deleteAlert(a.id)}
                aria-label="Delete alert"
                className="grid h-6 w-6 place-items-center rounded-md text-ink-500 transition hover:bg-white/10 hover:text-rose-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Trash2 size={12} />
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );
}

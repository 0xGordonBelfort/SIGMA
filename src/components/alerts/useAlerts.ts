"use client";

// useAlerts — ONE shared client store for the whole app's alerts.
//
// Founder 2026-08-27: every alert bell anywhere in the application feeds
// the same Alerts panel. That only holds if every bell reads the same
// state, so this is module-scoped (like UnreadBadge's poller and the
// workspace token store) rather than per-component: a bell in the trade
// view and the Alerts panel in the center dock are looking at one list,
// and arming from either updates both without a round trip.

import { useCallback, useEffect, useState } from "react";

export type AlertMetric = "PRICE" | "MARKET_CAP" | "CHANGE_24H";
export type AlertDirection = "ABOVE" | "BELOW";
export type AlertStatus = "ARMED" | "TRIGGERED" | "DISABLED";

export type AlertRow = {
  id: string;
  subjectKind: "TOKEN" | "MARKET";
  subjectId: string;
  subjectLabel: string;
  metric: AlertMetric;
  direction: AlertDirection;
  /** Decimal as a STRING — parsing to a float here would round a sub-cent
   *  threshold into a different alert than the one stored. */
  threshold: string;
  status: AlertStatus;
  triggeredValue: string | null;
  triggeredAt: string | null;
  repeat: boolean;
  lastCheckedAt: string | null;
  createdAt: string;
};

export type AlertsState = {
  alerts: AlertRow[];
  loading: boolean;
  failed: boolean;
  loaded: boolean;
  /** Signed out — the list is empty because there is no viewer, which is
   *  a different story from "you have no alerts". */
  unauthorized: boolean;
};

let state: AlertsState = {
  alerts: [],
  loading: true,
  failed: false,
  loaded: false,
  unauthorized: false,
};

const subscribers = new Set<(s: AlertsState) => void>();
let inFlight = false;
let timer: number | null = null;

const POLL_MS = 60_000;

function emit(next: Partial<AlertsState>) {
  state = { ...state, ...next };
  subscribers.forEach((fn) => fn(state));
}

export async function refreshAlerts(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  emit({ loading: true });
  try {
    const res = await fetch("/api/alerts", { cache: "no-store" });
    if (res.status === 401) {
      emit({
        alerts: [],
        loading: false,
        failed: false,
        loaded: true,
        unauthorized: true,
      });
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { alerts?: AlertRow[] };
    emit({
      alerts: Array.isArray(data.alerts) ? data.alerts : [],
      loading: false,
      failed: false,
      loaded: true,
      unauthorized: false,
    });
  } catch (err) {
    console.error("[alerts] load failed:", err);
    // Keep whatever is on screen; a failed refresh is not an empty list.
    emit({ loading: false, failed: true, loaded: true });
  } finally {
    inFlight = false;
  }
}

function onVisible() {
  if (!document.hidden) void refreshAlerts();
}

function start() {
  if (timer !== null) return;
  void refreshAlerts();
  timer = window.setInterval(() => {
    if (document.hidden) return;
    void refreshAlerts();
  }, POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
}

function stop() {
  if (timer === null) return;
  window.clearInterval(timer);
  timer = null;
  document.removeEventListener("visibilitychange", onVisible);
}

export type CreateAlertInput = {
  subjectId: string;
  subjectLabel: string;
  metric: AlertMetric;
  direction: AlertDirection;
  threshold: number;
  repeat?: boolean;
};

/** Arm an alert. Returns null on failure so callers can surface a real
 *  error instead of optimistically claiming the alert exists. */
export async function createAlert(input: CreateAlertInput): Promise<string | null> {
  try {
    const res = await fetch("/api/alerts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      console.error("[alerts] create failed:", res.status, body.error);
      return null;
    }
    const data = (await res.json()) as { alert?: { id: string } };
    await refreshAlerts();
    return data.alert?.id ?? null;
  } catch (err) {
    console.error("[alerts] create failed:", err);
    return null;
  }
}

export async function updateAlert(
  id: string,
  patch: { status?: "ARMED" | "DISABLED"; repeat?: boolean }
): Promise<boolean> {
  try {
    const res = await fetch(`/api/alerts/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return false;
    await refreshAlerts();
    return true;
  } catch {
    return false;
  }
}

export async function deleteAlert(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/alerts/${id}`, { method: "DELETE" });
    if (!res.ok) return false;
    await refreshAlerts();
    return true;
  } catch {
    return false;
  }
}

export function useAlerts(): AlertsState & { refresh: () => void } {
  const [snap, setSnap] = useState<AlertsState>(state);
  useEffect(() => {
    subscribers.add(setSnap);
    setSnap(state);
    start();
    return () => {
      subscribers.delete(setSnap);
      if (subscribers.size === 0) stop();
    };
  }, []);
  return { ...snap, refresh: useCallback(() => void refreshAlerts(), []) };
}

/** How many ARMED alerts a given subject has — drives the filled bell. */
export function useSubjectAlertCount(subjectId: string | null | undefined): number {
  const { alerts } = useAlerts();
  if (!subjectId) return 0;
  return alerts.filter((a) => a.subjectId === subjectId && a.status === "ARMED")
    .length;
}

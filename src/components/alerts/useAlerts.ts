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

/**
 * Bumped by every MUTATION. A response fetched before the current generation
 * describes a world that no longer exists and must not be emitted.
 *
 * ── WHY THE PLAIN `if (inFlight) return` WAS NOT ENOUGH ──
 * That guard exists to coalesce POLLS, and it is right for that. But
 * refreshAlerts is also the post-mutation reconcile, and it hits the same
 * guard: the 60s poller issues a GET at T0; the user deletes an alert at
 * T0+100ms; DELETE returns at T0+300ms and its refresh sees inFlight and
 * returns; at T0+400ms the ORIGINAL poll resolves with its pre-delete snapshot
 * and emits it. The deleted alert reappears in the panel and the bell
 * re-fills.
 *
 * It does not self-heal either: a second delete 404s, and deleteAlert returns
 * at `if (!res.ok) return false;` BEFORE its refresh — so the ghost survives
 * until the next 60s tick.
 *
 * (The read-only sibling in useWorkspaceTokens.ts is deliberately left alone:
 * with no mutations there, the plain guard is correct.)
 */
let generation = 0;
/** A refresh asked for while one was already running. */
let queued = false;

/** Invalidate any in-flight read. Call BEFORE a mutation's own refresh. */
function bumpGeneration(): void {
  generation += 1;
}

const POLL_MS = 60_000;

function emit(next: Partial<AlertsState>) {
  state = { ...state, ...next };
  subscribers.forEach((fn) => fn(state));
}

export async function refreshAlerts(): Promise<void> {
  // Coalesce, but REMEMBER that someone asked — otherwise a post-mutation
  // reconcile that lands mid-poll is silently dropped.
  if (inFlight) {
    queued = true;
    return;
  }
  inFlight = true;
  const gen = generation;
  emit({ loading: true });
  try {
    const res = await fetch("/api/alerts", { cache: "no-store" });
    if (res.status === 401) {
      if (gen !== generation) return;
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
    // A mutation landed while this was in flight — this snapshot is stale and
    // would resurrect whatever it changed.
    if (gen !== generation) return;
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
    if (queued) {
      queued = false;
      void refreshAlerts();
    }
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
    bumpGeneration();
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
    bumpGeneration();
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
    bumpGeneration();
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

"use client";
// The Max AI core state. One provider, one state model — the standalone chart
// view and the widget both mount this and read it through `useMaxAi()`.
// The on/off toggle lives HERE, not in either surface: when `enabled` is
// false the overlay layer and the signals rail render nothing.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Detection, MaxAiStatus } from "../types";

export const MAX_AI_STORAGE_KEY = "maxai:enabled";
const SYNC_EVENT = "maxai:enabled-change";

interface MaxAiState {
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  status: MaxAiStatus;
  detections: Detection[];
  /** True while detections come from the placeholder matcher. Every surface
   *  that lists them then wears a "Demo" tag. */
  demo: boolean;
  selectedId: string | null;
  selected: Detection | null;
  select: (id: string | null) => void;
  onRetry?: () => void;
}

const Ctx = createContext<MaxAiState | null>(null);

export function MaxAiProvider({
  detections,
  status = "ready",
  defaultEnabled = true,
  persist = true,
  demo = true,
  onRetry,
  children,
}: {
  /** Detections are from the placeholder matcher (the only one that exists
   *  today). Set false only when a real matcher supplies them. */
  demo?: boolean;
  detections: Detection[];
  status?: MaxAiStatus;
  defaultEnabled?: boolean;
  /** Remember the toggle in localStorage and keep every Max AI instance on the
   *  page in step. Off for side-by-side design previews. */
  persist?: boolean;
  onRetry?: () => void;
  children: ReactNode;
}) {
  const [enabled, setEnabledState] = useState(defaultEnabled);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!persist) return;
    const read = () => {
      try {
        const v = window.localStorage.getItem(MAX_AI_STORAGE_KEY);
        if (v != null) setEnabledState(v === "1");
      } catch {
        /* storage blocked — keep the default */
      }
    };
    read();
    window.addEventListener("storage", read);
    window.addEventListener(SYNC_EVENT, read);
    return () => {
      window.removeEventListener("storage", read);
      window.removeEventListener(SYNC_EVENT, read);
    };
  }, [persist]);

  const setEnabled = useCallback(
    (on: boolean) => {
      setEnabledState(on);
      if (!persist) return;
      try {
        window.localStorage.setItem(MAX_AI_STORAGE_KEY, on ? "1" : "0");
        window.dispatchEvent(new Event(SYNC_EVENT));
      } catch {
        /* storage blocked — the toggle still works for this view */
      }
    },
    [persist]
  );

  // Default the selection to the strongest detection that carries zones; drop it when the
  // detection it pointed at is gone (new market, new timeframe).
  const effectiveId =
    selectedId && detections.some((d) => d.id === selectedId)
      ? selectedId
      : ((detections.find((d) => d.zones.length > 0) ?? detections[0])?.id ?? null);

  const value = useMemo<MaxAiState>(
    () => ({
      enabled,
      setEnabled,
      status,
      detections,
      demo,
      selectedId: effectiveId,
      selected: detections.find((d) => d.id === effectiveId) ?? null,
      select: setSelectedId,
      onRetry,
    }),
    [enabled, setEnabled, status, detections, demo, effectiveId, onRetry]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMaxAi(): MaxAiState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useMaxAi must be used inside <MaxAiProvider>");
  return v;
}

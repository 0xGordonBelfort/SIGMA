"use client";

// Render controls + live progress, shown to a collection's creator.
//
// ── THE BUTTON NEVER WAITS FOR THE RENDER ──
// Compositing 10,000 PNGs is minutes of work. Pressing Render POSTs an
// enqueue, which returns immediately, and everything after that is polled
// progress: "Rendering 240 of 10,000…". A button that awaited the whole job
// would look hung, and a user who reloads mid-hang has no way to tell whether
// anything is happening.
//
// Progress is read from the ROWS (how many pieces have an imageUrl), not from
// the job's own tally, so the bar can never disagree with the grid beside it.

import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { ImageIcon, Loader2, AlertTriangle, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { responseErrorCopy, thrownErrorCopy, ViewerError } from "@/lib/mint/viewerError";

type Progress = {
  imagesRendered: boolean;
  total: number;
  rendered: number;
  percent: number;
  label: string;
  job: {
    id: string;
    status: "QUEUED" | "RUNNING" | "FAILED" | "COMPLETE" | "CANCELLED";
    lastError: string | null;
    attempts: number;
  } | null;
};

/** What the phone's own drawing of this panel is made from (collections/phone/LayerTools). */
export interface PictureToolsProps {
  total: number;
  rendered: number;
  percent: number;
  /** Every piece has its picture. */
  done: boolean;
  running: boolean;
  failed: boolean;
  busy: boolean;
  error: string | null;
  onStart: () => void;
  onStop: () => void;
}

/** Poll cadence while a render is in flight. Fast enough that the number moves
 *  visibly, slow enough that a 9-minute job is ~180 requests, not thousands. */
const POLL_MS = 3000;

export function CollectionRenderPanel({
  collectionId,
  className,
  view: View,
}: {
  collectionId: string;
  className?: string;
  /** Drawn by this in place of the card. */
  view?: ComponentType<PictureToolsProps>;
}) {
  const [p, setP] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const poll = useCallback(async () => {
    try {
      const res = await fetch(`/api/collections/${collectionId}/render`, { cache: "no-store" });
      if (!res.ok || !alive.current) return;
      const next = (await res.json()) as Progress;
      if (!alive.current) return;
      setP(next);
      // Keep polling only while there is something to watch. A finished or
      // failed render that kept polling would be a request every three seconds
      // for a number that will not change again.
      const running = next.job?.status === "QUEUED" || next.job?.status === "RUNNING";
      if (running && !next.imagesRendered) {
        timer.current = setTimeout(poll, POLL_MS);
      }
    } catch {
      /* transient — the next user action re-polls */
    }
  }, [collectionId]);

  useEffect(() => {
    alive.current = true;
    void poll();
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [poll]);

  const cancel = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/collections/${collectionId}/render`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) throw new ViewerError(responseErrorCopy(body, "Could not stop the render."));
      await poll();
    } catch (e) {
      setError(thrownErrorCopy(e, "Could not stop the render."));
    } finally {
      setBusy(false);
    }
  }, [busy, collectionId, poll]);

  const start = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/collections/${collectionId}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) throw new ViewerError(responseErrorCopy(body, "Could not start the render."));
      // Straight into polling — the enqueue returned, the work has not.
      await poll();
    } catch (e) {
      setError(thrownErrorCopy(e, "Could not start the render."));
    } finally {
      setBusy(false);
    }
  }, [busy, collectionId, poll]);

  if (!p || p.total === 0) return null;

  const status = p.job?.status;
  const running = status === "QUEUED" || status === "RUNNING";
  const failed = status === "FAILED";

  if (View) {
    return <View {...{ total: p.total, rendered: p.rendered, percent: p.percent, done: p.imagesRendered, running, failed, busy, error }} onStart={() => void start()} onStop={() => void cancel()} />;
  }

  return (
    <div className={cn("rounded-2xl border border-ink-700 bg-ink-800 px-4 py-3.5", className)}>
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-ink-900 text-ink-300">
          {p.imagesRendered ? (
            <Check size={14} className="text-emerald-400" />
          ) : running ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <ImageIcon size={14} />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">
            Item art
          </div>
          <div className="truncate text-[13px] font-bold text-white">{p.label}</div>
        </div>
        <span className="text-[13px] font-bold tabular-nums text-ink-300">{p.percent}%</span>
      </div>

      {/* Progress bar. Rendered whenever the set is incomplete, including
          before a job exists, so "0 of 10,000" is visibly a starting point
          rather than an empty panel. */}
      {!p.imagesRendered ? (
        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-ink-900">
          <div
            className="h-full rounded-full bg-emerald-400 transition-[width] duration-500"
            style={{ width: `${Math.max(2, p.percent)}%` }}
          />
        </div>
      ) : null}

      {failed && p.job?.lastError ? (
        <div className="mt-2.5 flex items-start gap-1.5 rounded-xl bg-red-500/10 px-2.5 py-2">
          <AlertTriangle size={13} className="mt-0.5 shrink-0 text-red-300" />
          <p className="text-[11.5px] leading-relaxed text-red-200">
            {p.job.lastError}
            {/* Said explicitly: a resumed render does not start over. */}
            <span className="mt-0.5 block text-ink-400">
              Restarting picks up from where it stopped — pieces already rendered are kept.
            </span>
          </p>
        </div>
      ) : null}

      {!p.imagesRendered && !running ? (
        <button
          type="button"
          onClick={start}
          disabled={busy}
          className="mt-2.5 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-white text-[12.5px] font-extrabold text-black transition disabled:opacity-60"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <ImageIcon size={13} />}
          {failed ? "Resume render" : p.rendered > 0 ? "Render the rest" : "Render item art"}
        </button>
      ) : null}

      {running ? (
        <>
          <p className="mt-2 text-[11.5px] leading-relaxed text-ink-400">
            This runs in the background — you can close this page and come back.
          </p>
          <button
            type="button"
            onClick={cancel}
            disabled={busy}
            className="mt-2 h-8 w-full rounded-xl border border-ink-700 text-[12px] font-bold text-ink-300 transition hover:border-ink-600 hover:text-white disabled:opacity-60"
          >
            Stop rendering
          </button>
        </>
      ) : null}

      {error ? <p className="mt-2 text-[12px] text-red-300">{error}</p> : null}
    </div>
  );
}

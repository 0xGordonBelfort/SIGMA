"use client";

// Cue Card Review — internal design-QA tool. Cycle every card variant one at a
// time on a neutral backdrop, Approve (capturing the live layout) or Reject
// (flagging for redesign). State persists to localStorage AND, on each
// decision, POSTs to /api/cue-card-review which merges the outcome into the
// canonical src/lib/cuecards/reviewedCardSpecs.ts that the app imports.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import {
  reviewCardBaseSpecById,
  type CapturedComputed,
  type ReviewOutcome,
  type ReviewStatus,
} from "@/lib/cuecards/reviewCardBaseSpecs";
import { reviewVariants } from "./catalog";

const LS_KEY = "sigma:cue-card-review:v1";

type OutcomeMap = Record<string, ReviewOutcome>;

function loadOutcomes(): OutcomeMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    return raw ? (JSON.parse(raw) as OutcomeMap) : {};
  } catch {
    return {};
  }
}

const STATUS_TONE: Record<ReviewStatus, string> = {
  pending: "text-ink-400 border-white/15 bg-white/5",
  approved: "text-emerald-300 border-emerald-400/40 bg-emerald-400/10",
  rejected: "text-rose-300 border-rose-400/40 bg-rose-400/10",
};

export function CueCardReviewClient() {
  const [mounted, setMounted] = useState(false);
  const [index, setIndex] = useState(0);
  const [outcomes, setOutcomes] = useState<OutcomeMap>({});
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [serverNote, setServerNote] = useState<string | null>(null);
  const cardHostRef = useRef<HTMLDivElement | null>(null);

  const total = reviewVariants.length;
  const current = reviewVariants[index]!;
  const currentOutcome = outcomes[current.id];
  const baseSpec = reviewCardBaseSpecById[current.id]!;

  // Restore persisted outcomes on mount (client-only → no hydration diff).
  useEffect(() => {
    setOutcomes(loadOutcomes());
    setMounted(true);
  }, []);

  const persistLocal = useCallback((next: OutcomeMap) => {
    try {
      window.localStorage.setItem(LS_KEY, JSON.stringify(next));
    } catch {
      /* storage full / disabled — in-memory state still holds for the session */
    }
  }, []);

  const persistServer = useCallback(
    async (id: string, outcome: ReviewOutcome) => {
      try {
        const res = await fetch("/api/cue-card-review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, ...outcome }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setServerNote("Saved to reviewedCardSpecs.ts (canonical) + localStorage");
      } catch {
        setServerNote("Saved to localStorage only — file write unavailable");
      }
    },
    [],
  );

  const setOutcome = useCallback(
    (id: string, outcome: ReviewOutcome) => {
      setOutcomes((prev) => {
        const next = { ...prev, [id]: outcome };
        persistLocal(next);
        return next;
      });
      void persistServer(id, outcome);
    },
    [persistLocal, persistServer],
  );

  const captureComputed = useCallback((): CapturedComputed | undefined => {
    const node = cardHostRef.current?.firstElementChild as HTMLElement | null;
    if (!node) return undefined;
    const r = node.getBoundingClientRect();
    const cs = window.getComputedStyle(node);
    return {
      width: Math.round(r.width),
      height: Math.round(r.height),
      borderRadius: cs.borderRadius,
      padding: cs.padding,
      backgroundColor: cs.backgroundColor,
      boxShadow: cs.boxShadow === "none" ? "none" : cs.boxShadow.slice(0, 80),
      capturedAt: new Date().toISOString(),
    };
  }, []);

  const approve = useCallback(() => {
    setOutcome(current.id, {
      status: "approved",
      approvedAt: new Date().toISOString(),
      capturedComputed: captureComputed(),
    });
    setRejecting(false);
  }, [current.id, captureComputed, setOutcome]);

  const confirmReject = useCallback(() => {
    setOutcome(current.id, {
      status: "rejected",
      rejectionNote: note.trim() || undefined,
    });
    setRejecting(false);
    setNote("");
  }, [current.id, note, setOutcome]);

  const go = useCallback(
    (dir: 1 | -1) => {
      setRejecting(false);
      setNote("");
      setServerNote(null);
      setIndex((i) => (i + dir + total) % total);
    },
    [total],
  );

  // Arrow-key navigation (ignored while typing a rejection note).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT")) return;
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "a" || e.key === "A") approve();
      else if (e.key === "r" || e.key === "R") setRejecting(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, approve]);

  const reviewedCount = useMemo(
    () =>
      Object.values(outcomes).filter(
        (o) => o.status === "approved" || o.status === "rejected",
      ).length,
    [outcomes],
  );
  const rejected = useMemo(
    () =>
      reviewVariants
        .map((v) => ({ v, o: outcomes[v.id] }))
        .filter((x) => x.o?.status === "rejected"),
    [outcomes],
  );

  const exportJson = useCallback(() => {
    const merged = reviewVariants.map((v) => {
      const base = reviewCardBaseSpecById[v.id]!;
      const o = outcomes[v.id];
      return { ...base, ...(o ?? {}), status: o?.status ?? "pending" };
    });
    const blob = new Blob([JSON.stringify(merged, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "reviewedCardSpecs.json";
    a.click();
    URL.revokeObjectURL(url);
  }, [outcomes]);

  const status: ReviewStatus = currentOutcome?.status ?? "pending";
  const pct = Math.round((reviewedCount / total) * 100);

  return (
    <div className="min-h-screen bg-[#0a0c0f] text-white">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#0a0c0f]/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-4 px-6 py-3">
          <div className="text-sm font-black uppercase tracking-widest text-emerald-400">
            Cue Card Review
          </div>
          <div className="text-xs text-ink-500">
            dev-only design QA · {total} variants
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={exportJson}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-ink-200 hover:bg-white/10"
            >
              Export JSON
            </button>
          </div>
        </div>
        {/* Progress bar */}
        <div className="mx-auto max-w-[1200px] px-6 pb-3">
          <div className="mb-1 flex items-center justify-between text-[11px] text-ink-400">
            <span>
              {reviewedCount} of {total} variants reviewed
            </span>
            <span>{pct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-emerald-400 transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-6 py-8">
        {/* Card label + category */}
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
            {current.category}
          </span>
          <h1 className="text-lg font-bold">{current.label}</h1>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${STATUS_TONE[status]}`}
          >
            {status}
          </span>
          <span className="text-xs text-ink-500">
            {index + 1} / {total}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
          {/* Isolated viewport */}
          <div className="flex min-h-[440px] flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#12151a] p-10">
            {mounted ? (
              // Anchor-click guard: neutralize whole-card <a>/Link navigation so
              // a stray click can't lose the review page. Buttons still work.
              <div
                onClickCapture={(e) => {
                  const a = (e.target as HTMLElement).closest("a[href]");
                  if (a) {
                    e.preventDefault();
                    e.stopPropagation();
                  }
                }}
                style={{ width: current.renderWidth }}
                ref={cardHostRef}
              >
                {current.render()}
              </div>
            ) : (
              <div className="text-sm text-ink-500">Loading card…</div>
            )}
          </div>

          {/* Spec + controls panel */}
          <aside className="flex flex-col gap-4">
            <div className="rounded-2xl border border-white/10 bg-[#12151a] p-4">
              <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ink-500">
                Authored spec
              </div>
              <dl className="space-y-2 text-xs">
                <SpecRow k="Aspect" v={baseSpec.aspectRatio} />
                <SpecRow k="Layout" v={baseSpec.layout} />
                <SpecRow k="Spacing" v={baseSpec.spacing} />
                <SpecRow k="Typography" v={baseSpec.typography} />
                <SpecRow k="Colors" v={baseSpec.colors} />
                <SpecRow k="Hover" v={baseSpec.hoverStates} />
                <SpecRow k="Metrics" v={baseSpec.metricPlacement} />
                {baseSpec.note ? (
                  <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2 text-[11px] text-amber-300">
                    Note: {baseSpec.note}
                  </div>
                ) : null}
              </dl>
            </div>

            {currentOutcome?.capturedComputed ? (
              <div className="rounded-2xl border border-emerald-400/30 bg-emerald-400/5 p-4">
                <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                  Captured on approval
                </div>
                <dl className="space-y-1.5 text-xs">
                  <SpecRow
                    k="Size"
                    v={`${currentOutcome.capturedComputed.width} × ${currentOutcome.capturedComputed.height} px`}
                  />
                  <SpecRow k="Radius" v={currentOutcome.capturedComputed.borderRadius} />
                  <SpecRow k="Padding" v={currentOutcome.capturedComputed.padding} />
                  <SpecRow k="Bg" v={currentOutcome.capturedComputed.backgroundColor} />
                  <SpecRow k="Shadow" v={currentOutcome.capturedComputed.boxShadow} />
                </dl>
              </div>
            ) : null}

            {currentOutcome?.status === "rejected" && currentOutcome.rejectionNote ? (
              <div className="rounded-2xl border border-rose-400/30 bg-rose-400/5 p-4 text-xs text-rose-200">
                <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-rose-300">
                  Rejection note
                </div>
                {currentOutcome.rejectionNote}
              </div>
            ) : null}

            {serverNote ? (
              <div className="text-[11px] text-ink-500">{serverNote}</div>
            ) : null}
          </aside>
        </div>

        {/* Decision controls */}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            onClick={() => go(-1)}
            className="rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-semibold hover:bg-white/10"
          >
            ← Prev
          </button>
          <button
            onClick={approve}
            className="rounded-xl bg-emerald-500 px-8 py-3 text-sm font-black uppercase tracking-wide text-black hover:bg-emerald-400"
          >
            Approve
          </button>
          <button
            onClick={() => setRejecting((v) => !v)}
            className="rounded-xl border border-rose-400/50 bg-rose-500/10 px-6 py-3 text-sm font-bold text-rose-300 hover:bg-rose-500/20"
          >
            Reject / Edit
          </button>
          <button
            onClick={() => go(1)}
            className="ml-auto rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-semibold hover:bg-white/10"
          >
            Next →
          </button>
        </div>

        {rejecting ? (
          <div className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-500/5 p-4">
            <label className="mb-2 block text-[11px] font-bold uppercase tracking-wider text-rose-300">
              Flag for redesign — note (optional)
            </label>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder="What needs to change before this variant is approved?"
              className="w-full rounded-lg border border-white/15 bg-[#0a0c0f] p-3 text-sm text-white outline-none focus:border-rose-400/60"
            />
            <div className="mt-2 flex gap-2">
              <button
                onClick={confirmReject}
                className="rounded-lg bg-rose-500 px-4 py-2 text-sm font-bold text-white hover:bg-rose-400"
              >
                Confirm reject
              </button>
              <button
                onClick={() => {
                  setRejecting(false);
                  setNote("");
                }}
                className="rounded-lg border border-white/15 px-4 py-2 text-sm text-ink-300 hover:bg-white/5"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {/* Keyboard hint */}
        <div className="mt-6 text-[11px] text-ink-600">
          Keys: ← / → navigate · A approve · R reject
        </div>

        {/* Flagged-for-redesign list */}
        {rejected.length > 0 ? (
          <div className="mt-8 rounded-2xl border border-rose-400/20 bg-rose-500/5 p-4">
            <div className="mb-3 text-[11px] font-bold uppercase tracking-wider text-rose-300">
              Flagged for redesign ({rejected.length})
            </div>
            <ul className="space-y-2">
              {rejected.map(({ v, o }) => (
                <li
                  key={v.id}
                  className="flex flex-wrap items-baseline gap-2 text-xs"
                >
                  <button
                    onClick={() =>
                      setIndex(reviewVariants.findIndex((x) => x.id === v.id))
                    }
                    className="font-semibold text-rose-200 underline-offset-2 hover:underline"
                  >
                    {v.label}
                  </button>
                  <span className="text-ink-500">{v.category}</span>
                  {o?.rejectionNote ? (
                    <span className="text-ink-400">— {o.rejectionNote}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </main>
    </div>
  );
}

function SpecRow({ k, v }: { k: string; v: string }) {
  return (
    <div className="grid grid-cols-[70px_1fr] gap-2">
      <dt className="text-ink-500">{k}</dt>
      <dd className="text-ink-200">{v}</dd>
    </div>
  );
}

// Wrap the whole tool in the reward-FX bus so approved cards behave exactly as
// they do in production (heart→diamond flight). Optional — every card is
// null-safe without it — but included for fidelity.
export default function CueCardReviewApp() {
  return (
    <DiamondRewardsProvider>
      <CueCardReviewClient />
    </DiamondRewardsProvider>
  );
}

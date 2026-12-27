"use client";

// Shared panel-body furniture: the honest empty state and the
// stale-data notice. One copy so four panels cannot drift into four
// different ways of saying "nothing here" or "this didn't load".

import type { ReactNode } from "react";
import { RotateCw, FlaskConical, Clock } from "lucide-react";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { EmptyList } from "@/components/ui/EmptyList";

export function PanelEmpty({
  icon,
  title,
  body,
  action,
  onPhone,
}: {
  icon?: ReactNode;
  title: string;
  body?: string;
  action?: { label: string; icon?: ReactNode; onClick: () => void };
  /** What a phone says instead of the title and the body. */
  onPhone?: string;
}) {
  // A phone's empty lists all look the one way (ui/EmptyList).
  if (usePhoneLayout()) return <EmptyList words={onPhone ?? title} under={onPhone ? undefined : body} action={action} />;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon && <span className="text-ink-500">{icon}</span>}
      <p className="text-[12.5px] font-bold text-ink-200">{title}</p>
      {body && <p className="max-w-[26ch] text-[11.5px] leading-snug text-ink-400">{body}</p>}
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:border-green-400/55 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          {action.icon}
          {action.label}
        </button>
      )}
    </div>
  );
}

/** Sits ABOVE still-valid rows when the latest refresh failed. */
export function PanelNotice({
  children,
  onRetry,
}: {
  children: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="mx-1 mb-1 flex items-center justify-between gap-2 rounded-lg border border-ink-700/70 bg-ink-900 px-2.5 py-1.5">
      <span className="text-[11px] text-ink-400">{children}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-ink-200 transition hover:text-white focus:outline-none focus-visible:underline"
        >
          <RotateCw size={11} />
          Retry
        </button>
      )}
    </div>
  );
}

/** Shown ABOVE fixture rows. The founder asked for fixtures as a fallback
 *  when the market API is down; this banner is the condition on that —
 *  sample numbers that look like live market data are worse than an empty
 *  panel, so the fallback always announces itself.
 *
 *  TWO BOARDS WEAR IT FOR TWO DIFFERENT REASONS, which is why `label` is a
 *  prop rather than a constant:
 *    Memes  — live data exists and the feed is DOWN, so the fixture is a
 *             fallback and there is something to Retry. That is the default.
 *    Stocks — there is no equity feed to be down yet (founder 2026-10-09:
 *             "Stocks ships as chrome with mock data … until the Pyth API is
 *             piped in"), so "market feed unavailable" would be the wrong
 *             story and there is nothing to retry. It passes its own words
 *             and no onRetry.
 *  The amber plate and the flask stay identical on purpose: one visual for
 *  "do not act on these numbers", however they got here. */
export function SampleDataBanner({
  onRetry,
  label = "Sample data — market feed unavailable",
}: {
  onRetry?: () => void;
  label?: string;
}) {
  return (
    // The desktop's alone: a phone shows no sample or preview badge.
    <div className="mx-1 mb-1 flex max-lg:hidden items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] px-2.5 py-1.5">
      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
        <FlaskConical size={11} />
        {label}
      </span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-amber-200 transition hover:text-white focus:outline-none focus-visible:underline"
        >
          <RotateCw size={11} />
          Retry
        </button>
      )}
    </div>
  );
}

/** Live rows, but the sync sweep has gone quiet. The figures are real and
 *  were true at `syncedAt` — saying nothing would present them as current. */
export function StaleBanner({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="mx-1 mb-1 flex items-center justify-between gap-2 rounded-lg border border-ink-700/70 bg-ink-900 px-2.5 py-1.5">
      <span className="flex items-center gap-1.5 text-[11px] text-ink-400">
        <Clock size={11} />
        Prices may be delayed
      </span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-ink-200 transition hover:text-white focus:outline-none focus-visible:underline"
        >
          <RotateCw size={11} />
          Retry
        </button>
      )}
    </div>
  );
}

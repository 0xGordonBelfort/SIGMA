"use client";

// Shared panel-body furniture: the honest empty state and the
// stale-data notice. One copy so four panels cannot drift into four
// different ways of saying "nothing here" or "this didn't load".

import type { ReactNode } from "react";
import { RotateCw } from "lucide-react";

export function PanelEmpty({
  icon,
  title,
  body,
  action,
}: {
  icon?: ReactNode;
  title: string;
  body?: string;
  action?: { label: string; icon?: ReactNode; onClick: () => void };
}) {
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

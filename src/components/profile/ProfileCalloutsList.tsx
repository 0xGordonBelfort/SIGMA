// ProfileCalloutsList — round 37 (item 3): the profile's "Call Outs"
// tab body. Presentational: the real page feeds it the user's Callout
// rows (prisma.callout, newest first); the dev replica feeds demo rows.
// Each row: 📣 subject · market cap at call · status chip · when.
// Rows with an `href` deep-link to their subject (audit 2026-08-10:
// every row was an inert div).

import Link from "next/link";
import { Megaphone } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatRelative } from "@/lib/utils";

export interface ProfileCalloutRow {
  id: string;
  subjectName: string;
  subjectKind: "TOKEN" | "MARKET";
  calledAtMarketCapUsd: number;
  /** Highest whole multiple already rewarded (1 = base). */
  lastMultipleAwarded: number;
  status: "OPEN" | "RESOLVED" | string;
  createdAt: string;
  /** Deep link to the called subject — the token's trading view or the
   *  market's page. Omit/null → the row renders inert (subject gone). */
  href?: string | null;
}

function fmtUsd(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

export function ProfileCalloutsList({ rows }: { rows: ProfileCalloutRow[] }) {
  if (rows.length === 0) {
    return (
      <div className="px-6 py-16 text-center text-ink-400">
        No call outs yet — fire one from any token&apos;s 📣 button.
      </div>
    );
  }
  return (
    <div className="divide-y divide-ink-700/50" data-testid="profile-callouts">
      {rows.map((r) => {
        const body = (
          <>
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-green-500/10 text-green-300 ring-1 ring-inset ring-green-400/25">
            <Megaphone size={15} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-[13.5px] font-extrabold text-white">
                {r.subjectName}
              </span>
              <span className="shrink-0 rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-ink-300 ring-1 ring-inset ring-white/10">
                {r.subjectKind === "MARKET" ? "Market" : "Token"}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-ink-400">
              Called at{" "}
              <span className="font-bold tabular-nums text-ink-200">
                {fmtUsd(r.calledAtMarketCapUsd)}
              </span>{" "}
              MC · {formatRelative(r.createdAt)}
            </div>
          </div>
          {r.lastMultipleAwarded > 1 && (
            <span
              className="shrink-0 text-[12px] font-extrabold tabular-nums text-green-300"
              style={{ textShadow: "0 0 6px rgba(74,222,128,0.5)" }}
            >
              {r.lastMultipleAwarded}×
            </span>
          )}
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide ring-1 ring-inset",
              r.status === "OPEN"
                ? "bg-green-500/10 text-green-300 ring-green-400/30"
                : "bg-white/[0.05] text-ink-300 ring-white/10"
            )}
          >
            {r.status.toLowerCase()}
          </span>
          </>
        );
        const rowCls = "flex items-center gap-3 px-4 py-3";
        return r.href ? (
          <Link
            key={r.id}
            href={r.href}
            className={cn(rowCls, "transition hover:bg-white/[0.04]")}
          >
            {body}
          </Link>
        ) : (
          <div key={r.id} className={rowCls}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import type {
  Category,
  Disposition,
  Finding,
  Severity,
  Status,
} from "./findings";

type Meta = {
  generatedAt: string;
  remediatedAt: string;
  branch: string;
  method: string;
  scope: string;
  counts: Record<string, number>;
};

const SEV_ORDER: Severity[] = ["high", "medium", "low"];

const SEV_STYLE: Record<
  Severity,
  { label: string; dot: string; pill: string; bar: string }
> = {
  high: {
    label: "High",
    dot: "bg-red-500",
    pill: "bg-red-500/15 text-red-300 border-red-500/40",
    bar: "bg-red-500",
  },
  medium: {
    label: "Medium",
    dot: "bg-amber-400",
    pill: "bg-amber-400/15 text-amber-200 border-amber-400/40",
    bar: "bg-amber-400",
  },
  low: {
    label: "Low",
    dot: "bg-sky-400",
    pill: "bg-sky-400/15 text-sky-200 border-sky-400/40",
    bar: "bg-sky-400",
  },
};

const STATUS_ORDER: Status[] = ["open", "partial", "fixed", "closed"];

const STATUS_STYLE: Record<
  Status,
  { label: string; pill: string; glyph: string; blurb: string }
> = {
  open: {
    label: "Open",
    pill: "bg-orange-500/15 text-orange-200 border-orange-500/40",
    glyph: "○",
    blurb: "Not fixed — the blocker is recorded on each item.",
  },
  partial: {
    label: "Partial",
    pill: "bg-violet-500/15 text-violet-200 border-violet-500/40",
    glyph: "◐",
    blurb: "The fixable half landed; the remainder is documented.",
  },
  fixed: {
    label: "Fixed",
    pill: "bg-emerald-500/15 text-emerald-200 border-emerald-500/40",
    glyph: "✓",
    blurb: "Repaired on the remediation branch and typecheck-verified.",
  },
  closed: {
    label: "Closed",
    pill: "bg-zinc-500/15 text-zinc-300 border-zinc-500/40",
    glyph: "—",
    blurb: "Investigated and proven not to be a defect.",
  },
};

const DISPOSITION_LABEL: Record<Disposition, string> = {
  fixed: "Fixed",
  "needs-migration": "Needs schema migration",
  "needs-infra": "Needs infrastructure",
  "needs-decision": "Needs product decision",
  "needs-permission": "Needs your authorization",
  "needs-redeploy": "Needs on-chain redeploy",
  "deferred-feature": "Deferred feature",
  "locked-design": "Locked design",
  "closed-no-defect": "Not a defect",
};

const CATEGORY_LABEL: Record<Category, string> = {
  security: "Security",
  correctness: "Correctness",
  "data-integrity": "Data integrity",
  performance: "Performance",
  "incomplete-wiring": "Incomplete wiring",
  inconsistency: "Inconsistency",
  "error-handling": "Error handling",
  maintainability: "Maintainability",
  config: "Config / build",
};

export function AuditClient({
  findings,
  meta,
}: {
  findings: Finding[];
  meta: Meta;
}) {
  const [statusTab, setStatusTab] = useState<Status | "all">("open");
  const [severity, setSeverity] = useState<Severity | "all">("all");
  const [disposition, setDisposition] = useState<Disposition | "all">("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const statusCounts = useMemo(() => {
    const c = { open: 0, partial: 0, fixed: 0, closed: 0 } as Record<
      Status,
      number
    >;
    for (const f of findings) c[f.status]++;
    return c;
  }, [findings]);

  const sevCounts = useMemo(() => {
    const c: Record<string, number> = { high: 0, medium: 0, low: 0 };
    for (const f of findings) {
      if (statusTab === "all" || f.status === statusTab) c[f.severity]++;
    }
    return c;
  }, [findings, statusTab]);

  const dispoCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of findings) {
      if (statusTab !== "all" && f.status !== statusTab) continue;
      c[f.disposition] = (c[f.disposition] ?? 0) + 1;
    }
    return c;
  }, [findings, statusTab]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return findings
      .filter((f) => (statusTab === "all" ? true : f.status === statusTab))
      .filter((f) => (severity === "all" ? true : f.severity === severity))
      .filter((f) => (disposition === "all" ? true : f.disposition === disposition))
      .filter((f) => {
        if (!q) return true;
        return (
          f.title.toLowerCase().includes(q) ||
          f.description.toLowerCase().includes(q) ||
          f.file.toLowerCase().includes(q) ||
          f.area.toLowerCase().includes(q) ||
          (f.dispositionNote ?? "").toLowerCase().includes(q) ||
          (f.evidence ?? "").toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity)
      );
  }, [findings, statusTab, severity, disposition, query]);

  const total = findings.length;
  const resolved = statusCounts.fixed + statusCounts.closed;
  const pct = Math.round((resolved / total) * 100);

  return (
    <div className="min-h-screen bg-[#07090c] text-zinc-200 antialiased">
      <header className="border-b border-white/10 bg-gradient-to-b from-emerald-950/30 to-transparent">
        <div className="mx-auto max-w-5xl px-6 py-8">
          <div className="flex items-center gap-2 text-emerald-400">
            <span className="text-2xl font-bold tracking-tight">Σ</span>
            <span className="text-xs font-semibold uppercase tracking-[0.22em] text-emerald-400/80">
              Technical Due-Diligence Audit
            </span>
          </div>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-white">
            Sigma — Audit &amp; Remediation Status
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-zinc-400">
            Every finding from the codebase and live-server audit, each carrying
            a definitive outcome. Nothing is undocumented: an item is either
            fixed, proven not to be a defect, or open with the specific blocker
            and what would clear it.
          </p>

          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-xs text-zinc-500">
            <Meta k="Audited" v={meta.generatedAt} />
            <Meta k="Remediated" v={meta.remediatedAt} />
            <Meta k="Branch" v={meta.branch} />
            <Meta k="Scope" v={meta.scope} />
          </div>

          {/* Resolution bar */}
          <div className="mt-6">
            <div className="mb-1.5 flex items-baseline justify-between text-xs">
              <span className="text-zinc-400">
                <span className="font-semibold text-emerald-300">{resolved}</span>{" "}
                of {total} resolved
              </span>
              <span className="text-zinc-600">{pct}%</span>
            </div>
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/5">
              <div
                className="bg-emerald-500"
                style={{ width: `${(statusCounts.fixed / total) * 100}%` }}
              />
              <div
                className="bg-zinc-500"
                style={{ width: `${(statusCounts.closed / total) * 100}%` }}
              />
              <div
                className="bg-violet-500"
                style={{ width: `${(statusCounts.partial / total) * 100}%` }}
              />
              <div
                className="bg-orange-500"
                style={{ width: `${(statusCounts.open / total) * 100}%` }}
              />
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {STATUS_ORDER.map((s) => (
              <StatusCard
                key={s}
                status={s}
                value={statusCounts[s]}
                active={statusTab === s}
                onClick={() => setStatusTab(statusTab === s ? "all" : s)}
              />
            ))}
          </div>
        </div>
      </header>

      <div className="sticky top-0 z-10 border-b border-white/10 bg-[#07090c]/95 backdrop-blur">
        <div className="mx-auto max-w-5xl px-6 py-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              <Tab
                active={statusTab === "all"}
                onClick={() => setStatusTab("all")}
                label="All"
                count={total}
              />
              {STATUS_ORDER.map((s) => (
                <Tab
                  key={s}
                  active={statusTab === s}
                  onClick={() => setStatusTab(s)}
                  label={STATUS_STYLE[s].label}
                  count={statusCounts[s]}
                />
              ))}
            </div>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title, file, blocker…"
              className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-zinc-200 outline-none placeholder:text-zinc-600 focus:border-emerald-500/50 sm:w-72"
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[10px] uppercase tracking-wide text-zinc-600">
              Severity
            </span>
            <Chip
              active={severity === "all"}
              onClick={() => setSeverity("all")}
              label="Any"
            />
            {SEV_ORDER.map((s) => (
              <Chip
                key={s}
                active={severity === s}
                onClick={() => setSeverity(s)}
                label={`${SEV_STYLE[s].label} · ${sevCounts[s] ?? 0}`}
                dot={SEV_STYLE[s].dot}
              />
            ))}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[10px] uppercase tracking-wide text-zinc-600">
              Blocker
            </span>
            <Chip
              active={disposition === "all"}
              onClick={() => setDisposition("all")}
              label="Any"
            />
            {(Object.keys(DISPOSITION_LABEL) as Disposition[])
              .filter((d) => (dispoCounts[d] ?? 0) > 0)
              .map((d) => (
                <Chip
                  key={d}
                  active={disposition === d}
                  onClick={() => setDisposition(d)}
                  label={`${DISPOSITION_LABEL[d]} · ${dispoCounts[d]}`}
                />
              ))}
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-5xl px-6 py-6">
        {statusTab !== "all" ? (
          <p className="mb-4 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-zinc-400">
            <span className="font-semibold text-zinc-300">
              {STATUS_STYLE[statusTab].label}:
            </span>{" "}
            {STATUS_STYLE[statusTab].blurb}
          </p>
        ) : null}

        <p className="mb-4 text-xs text-zinc-500">
          Showing {visible.length} of {total}
        </p>

        {visible.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-white/5 px-6 py-16 text-center text-sm text-zinc-500">
            No findings match the current filters.
          </div>
        ) : (
          <ol className="space-y-3">
            {visible.map((f) => {
              const sev = SEV_STYLE[f.severity];
              const st = STATUS_STYLE[f.status];
              const isOpen = open[f.id] ?? false;
              return (
                <li
                  key={f.id}
                  className="group relative overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]"
                >
                  <div
                    className={`absolute inset-y-0 left-0 w-1 ${sev.bar}`}
                    aria-hidden
                  />
                  <div className="py-4 pl-5 pr-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${st.pill}`}
                      >
                        <span aria-hidden>{st.glyph}</span>
                        {st.label}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${sev.pill}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${sev.dot}`} />
                        {sev.label}
                      </span>
                      <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-zinc-400">
                        {CATEGORY_LABEL[f.category]}
                      </span>
                      <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-zinc-500">
                        {f.area}
                      </span>
                      <span className="ml-auto font-mono text-[11px] text-zinc-600">
                        {f.id}
                      </span>
                    </div>

                    <h3 className="mt-2.5 text-[15px] font-semibold leading-snug text-white">
                      {f.title}
                    </h3>

                    <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
                      {f.description}
                    </p>

                    {/* The outcome: what happened, or why it did not. */}
                    {f.dispositionNote ? (
                      <div
                        className={`mt-3 rounded-lg border px-3 py-2 ${
                          f.status === "fixed"
                            ? "border-emerald-500/20 bg-emerald-500/[0.06]"
                            : f.status === "closed"
                              ? "border-white/10 bg-white/[0.03]"
                              : "border-orange-500/20 bg-orange-500/[0.06]"
                        }`}
                      >
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                          {f.status === "fixed"
                            ? "Resolution"
                            : f.status === "closed"
                              ? "Why this is not a defect"
                              : `Blocked · ${DISPOSITION_LABEL[f.disposition]}`}
                        </div>
                        <p className="text-[13px] leading-relaxed text-zinc-300">
                          {f.dispositionNote}
                        </p>
                      </div>
                    ) : null}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <code className="rounded-md border border-emerald-500/20 bg-emerald-500/5 px-2 py-1 font-mono text-[12px] text-emerald-300">
                        {f.file}
                        {f.lines && f.lines !== "0" ? (
                          <span className="text-emerald-400/70">:{f.lines}</span>
                        ) : null}
                      </code>
                      {f.evidence ? (
                        <button
                          type="button"
                          onClick={() =>
                            setOpen((o) => ({ ...o, [f.id]: !isOpen }))
                          }
                          className="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                        >
                          {isOpen ? "Hide evidence" : "Show evidence"}
                        </button>
                      ) : null}
                    </div>

                    {f.evidence && isOpen ? (
                      <pre className="mt-2.5 overflow-x-auto rounded-lg border border-white/10 bg-black/40 px-3 py-2.5 font-mono text-[12px] leading-relaxed text-zinc-400">
                        {f.evidence}
                      </pre>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </main>

      <footer className="mx-auto max-w-5xl px-6 pb-12 pt-4 text-xs leading-relaxed text-zinc-600">
        {meta.method}
        <br />
        Dev-only route · read-only · hard-404s outside <code>next dev</code>.
        Line numbers reflect the checkout at audit time.
      </footer>
    </div>
  );
}

function Meta({ k, v }: { k: string; v: string }) {
  return (
    <span>
      <span className="text-zinc-600">{k}: </span>
      <span className="text-zinc-400">{v}</span>
    </span>
  );
}

function StatusCard({
  status,
  value,
  active,
  onClick,
}: {
  status: Status;
  value: number;
  active: boolean;
  onClick: () => void;
}) {
  const st = STATUS_STYLE[status];
  const tone =
    status === "fixed"
      ? "text-emerald-300"
      : status === "open"
        ? "text-orange-300"
        : status === "partial"
          ? "text-violet-300"
          : "text-zinc-300";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border bg-white/[0.03] px-4 py-3 text-left transition-colors ${
        active
          ? "border-emerald-500/50 bg-emerald-500/[0.07]"
          : "border-white/10 hover:border-white/20"
      }`}
    >
      <div className={`text-2xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="mt-0.5 text-[11px] uppercase tracking-wide text-zinc-500">
        {st.label}
      </div>
    </button>
  );
}

function Tab({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
        active
          ? "bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/40"
          : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
      }`}
    >
      {label}
      <span
        className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
          active
            ? "bg-emerald-500/20 text-emerald-200"
            : "bg-white/5 text-zinc-500"
        }`}
      >
        {count}
      </span>
    </button>
  );
}

function Chip({
  active,
  onClick,
  label,
  dot,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  dot?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
        active
          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
          : "border-white/10 bg-white/[0.03] text-zinc-500 hover:text-zinc-300"
      }`}
    >
      {dot ? <span className={`h-1.5 w-1.5 rounded-full ${dot}`} /> : null}
      {label}
    </button>
  );
}

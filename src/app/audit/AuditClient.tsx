"use client";

import { useMemo, useState } from "react";
import type { Category, Finding, Severity } from "./findings";

type Meta = {
  generatedAt: string;
  branch: string;
  method: string;
  scope: string;
};

const SEV_ORDER: Severity[] = ["high", "medium", "low"];

const SEV_STYLE: Record<
  Severity,
  { label: string; dot: string; pill: string; ring: string; bar: string }
> = {
  high: {
    label: "High",
    dot: "bg-red-500",
    pill: "bg-red-500/15 text-red-300 border-red-500/40",
    ring: "hover:border-red-500/40",
    bar: "bg-red-500",
  },
  medium: {
    label: "Medium",
    dot: "bg-amber-400",
    pill: "bg-amber-400/15 text-amber-200 border-amber-400/40",
    ring: "hover:border-amber-400/40",
    bar: "bg-amber-400",
  },
  low: {
    label: "Low",
    dot: "bg-sky-400",
    pill: "bg-sky-400/15 text-sky-200 border-sky-400/40",
    ring: "hover:border-sky-400/40",
    bar: "bg-sky-400",
  },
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

type Tab = "all" | Severity;

export function AuditClient({
  findings,
  meta,
}: {
  findings: Finding[];
  meta: Meta;
}) {
  const [tab, setTab] = useState<Tab>("all");
  const [category, setCategory] = useState<Category | "all">("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const counts = useMemo(() => {
    const c: Record<Severity, number> = { high: 0, medium: 0, low: 0 };
    for (const f of findings) c[f.severity]++;
    return c;
  }, [findings]);

  const categories = useMemo(() => {
    const set = new Set<Category>();
    for (const f of findings) set.add(f.category);
    return SEV_ORDER.length
      ? Array.from(set).sort((a, b) =>
          CATEGORY_LABEL[a].localeCompare(CATEGORY_LABEL[b])
        )
      : [];
  }, [findings]);

  const categoryCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of findings) c[f.category] = (c[f.category] ?? 0) + 1;
    return c;
  }, [findings]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return findings
      .filter((f) => (tab === "all" ? true : f.severity === tab))
      .filter((f) => (category === "all" ? true : f.category === category))
      .filter((f) => {
        if (!q) return true;
        return (
          f.title.toLowerCase().includes(q) ||
          f.description.toLowerCase().includes(q) ||
          f.file.toLowerCase().includes(q) ||
          f.area.toLowerCase().includes(q) ||
          (f.evidence ?? "").toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity)
      );
  }, [findings, tab, category, query]);

  const total = findings.length;

  return (
    <div className="min-h-screen bg-[#07090c] text-zinc-200 antialiased">
      {/* Header */}
      <header className="border-b border-white/10 bg-gradient-to-b from-emerald-950/30 to-transparent">
        <div className="mx-auto max-w-5xl px-6 py-8">
          <div className="flex items-center gap-2 text-emerald-400">
            <span className="text-2xl font-bold tracking-tight">Σ</span>
            <span className="text-xs font-semibold uppercase tracking-[0.22em] text-emerald-400/80">
              Technical Due-Diligence Audit
            </span>
          </div>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-white">
            Sigma — Performance &amp; Risk Audit
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-zinc-400">
            Read-only catalog of every high, medium, and low severity issue
            found across the codebase and live server behavior — bugs,
            security risks, incomplete wiring, performance problems, data
            integrity, and inconsistencies. Nothing here has been changed.
          </p>

          <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-xs text-zinc-500">
            <Meta k="Generated" v={meta.generatedAt} />
            <Meta k="Branch" v={meta.branch} />
            <Meta k="Scope" v={meta.scope} />
          </div>
          <p className="mt-2 text-xs text-zinc-600">{meta.method}</p>

          {/* Severity summary */}
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <SummaryCard label="Total findings" value={total} tone="total" />
            <SummaryCard label="High" value={counts.high} tone="high" />
            <SummaryCard label="Medium" value={counts.medium} tone="medium" />
            <SummaryCard label="Low" value={counts.low} tone="low" />
          </div>
        </div>
      </header>

      {/* Controls */}
      <div className="sticky top-0 z-10 border-b border-white/10 bg-[#07090c]/95 backdrop-blur">
        <div className="mx-auto max-w-5xl px-6 py-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              <TabButton
                active={tab === "all"}
                onClick={() => setTab("all")}
                label="All"
                count={total}
              />
              {SEV_ORDER.map((s) => (
                <TabButton
                  key={s}
                  active={tab === s}
                  onClick={() => setTab(s)}
                  label={SEV_STYLE[s].label}
                  count={counts[s]}
                  dot={SEV_STYLE[s].dot}
                />
              ))}
            </div>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search title, file, description…"
              className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-zinc-200 outline-none placeholder:text-zinc-600 focus:border-emerald-500/50 sm:w-72"
            />
          </div>

          {/* Category chips */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Chip
              active={category === "all"}
              onClick={() => setCategory("all")}
              label="All categories"
            />
            {categories.map((c) => (
              <Chip
                key={c}
                active={category === c}
                onClick={() => setCategory(c)}
                label={`${CATEGORY_LABEL[c]} · ${categoryCounts[c] ?? 0}`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Findings list */}
      <main className="mx-auto max-w-5xl px-6 py-6">
        <p className="mb-4 text-xs text-zinc-500">
          Showing {visible.length} of {total}
          {tab !== "all" ? ` · ${SEV_STYLE[tab].label} severity` : ""}
          {category !== "all" ? ` · ${CATEGORY_LABEL[category]}` : ""}
        </p>

        {visible.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-white/5 px-6 py-16 text-center text-sm text-zinc-500">
            No findings match the current filters.
          </div>
        ) : (
          <ol className="space-y-3">
            {visible.map((f, i) => {
              const sev = SEV_STYLE[f.severity];
              const isOpen = open[f.id] ?? false;
              return (
                <li
                  key={f.id}
                  className={`group relative overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] transition-colors ${sev.ring}`}
                >
                  <div
                    className={`absolute inset-y-0 left-0 w-1 ${sev.bar}`}
                    aria-hidden
                  />
                  <div className="pl-5 pr-4 py-4">
                    <div className="flex flex-wrap items-center gap-2">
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
                        #{String(i + 1).padStart(2, "0")}
                      </span>
                    </div>

                    <h3 className="mt-2.5 text-[15px] font-semibold leading-snug text-white">
                      {f.title}
                    </h3>

                    <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
                      {f.description}
                    </p>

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

      <footer className="mx-auto max-w-5xl px-6 pb-12 pt-4 text-xs text-zinc-600">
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

function SummaryCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "total" | Severity;
}) {
  const toneRing =
    tone === "high"
      ? "border-red-500/30"
      : tone === "medium"
        ? "border-amber-400/30"
        : tone === "low"
          ? "border-sky-400/30"
          : "border-emerald-500/30";
  const toneText =
    tone === "high"
      ? "text-red-300"
      : tone === "medium"
        ? "text-amber-200"
        : tone === "low"
          ? "text-sky-200"
          : "text-emerald-300";
  return (
    <div className={`rounded-xl border bg-white/[0.03] px-4 py-3 ${toneRing}`}>
      <div className={`text-2xl font-bold tabular-nums ${toneText}`}>
        {value}
      </div>
      <div className="mt-0.5 text-[11px] uppercase tracking-wide text-zinc-500">
        {label}
      </div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  label,
  count,
  dot,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
  dot?: string;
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
      {dot ? <span className={`h-1.5 w-1.5 rounded-full ${dot}`} /> : null}
      {label}
      <span
        className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
          active ? "bg-emerald-500/20 text-emerald-200" : "bg-white/5 text-zinc-500"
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
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
        active
          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
          : "border-white/10 bg-white/[0.03] text-zinc-500 hover:text-zinc-300"
      }`}
    >
      {label}
    </button>
  );
}

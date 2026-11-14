"use client";

// PredictionMarketManager — founder-only prediction-market admin.
//
// Surfaces every market (any status, any category) as a sortable
// paginated table, with one-click approve / reject for SUGGESTED
// rows and a single create + edit drawer that handles ALL
// admin-configurable fields:
//   • slug, question, description
//   • category, marketType, status
//   • closesAt, resolvesAt (datetime-local inputs)
//   • outcomes (label / order / currentPrice / volume) with
//     add + remove rows
//   • liquidityUsdc
//   • diamondRewardBase + diamondRewardPerDollar
//   • imageUrl (uploads via /api/upload/prediction-market — same
//     S3 endpoint the user-side SuggestMarketDrawer uses)
//
// marketNumber is auto-assigned by the autoincrement default on
// the Prisma column; the create form shows it as "auto-assigned"
// and the edit form renders it read-only.
//
// API:
//   GET    /api/admin/prediction-markets        → list
//   POST   /api/admin/prediction-markets        → create
//   PATCH  /api/admin/prediction-markets/[id]   → edit
//   DELETE /api/admin/prediction-markets/[id]   → hard delete
//   POST   /api/admin/prediction-markets/[id]/approve → → status OPEN
//   POST   /api/admin/prediction-markets/[id]/reject  → → status REJECTED

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Input";

interface AdminOutcome {
  id?: string;
  label: string;
  order: number;
  currentPrice: string | number;
  volumeUsdc: string | number;
  sportsTeamName?: string | null;
  sportsTeamLogoUrl?: string | null;
  sportsTeamColorHex?: string | null;
}

interface AdminMarket {
  id: string;
  slug: string;
  marketNumber: number | null;
  question: string;
  description: string;
  imageUrl: string | null;
  category: string;
  marketType: string;
  status: string;
  closesAt: string;
  resolvesAt: string;
  volumeUsdc: string;
  betCount: number;
  liquidityUsdc: string | null;
  diamondRewardBase: number;
  diamondRewardPerDollar: string;
  heartCount: number;
  replyCount: number;
  repostCount: number;
  bookmarkCount: number;
  shareCount: number;
  engagementCount: number;
  createdAt: string;
  outcomes: AdminOutcome[];
}

const CATEGORIES = [
  "POLITICS",
  "CRYPTO",
  "SPORTS",
  "ENTERTAINMENT",
  "TECH",
  "CULTURE",
  "FINANCE",
  "GENERAL",
] as const;
const MARKET_TYPES = [
  "BINARY",
  "MULTI_OUTCOME",
  "CRYPTO_MICRO",
  "SPORTS",
] as const;
const STATUSES = [
  "SUGGESTED",
  "OPEN",
  "CLOSED",
  "RESOLVED",
  "REJECTED",
] as const;

const PAGE_SIZE = 25;

type SortKey = "marketNumber" | "volume" | "category" | "status";

export function PredictionMarketManager() {
  const [markets, setMarkets] = useState<AdminMarket[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<AdminMarket | null>(null);
  const [creating, setCreating] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("marketNumber");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(0);
  const [filterStatus, setFilterStatus] = useState<string>("ALL");

  async function refresh() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/prediction-markets", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      setMarkets(data.markets ?? []);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    refresh();
  }, []);

  const filteredSorted = useMemo(() => {
    let list = [...markets];
    if (filterStatus !== "ALL") {
      list = list.filter((m) => m.status === filterStatus);
    }
    list.sort((a, b) => {
      let av: number | string = 0;
      let bv: number | string = 0;
      switch (sortKey) {
        case "marketNumber":
          av = a.marketNumber ?? 0;
          bv = b.marketNumber ?? 0;
          break;
        case "volume":
          av = Number(a.volumeUsdc);
          bv = Number(b.volumeUsdc);
          break;
        case "category":
          av = a.category;
          bv = b.category;
          break;
        case "status":
          av = a.status;
          bv = b.status;
          break;
      }
      if (av < bv) return sortDir === "asc" ? -1 : 1;
      if (av > bv) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return list;
  }, [markets, sortKey, sortDir, filterStatus]);

  const pageCount = Math.max(1, Math.ceil(filteredSorted.length / PAGE_SIZE));
  const pageMarkets = filteredSorted.slice(
    page * PAGE_SIZE,
    (page + 1) * PAGE_SIZE
  );

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
    setPage(0);
  }

  async function approve(m: AdminMarket) {
    const res = await fetch(
      `/api/admin/prediction-markets/${m.id}/approve`,
      { method: "POST" }
    );
    if (res.ok) refresh();
  }
  async function reject(m: AdminMarket) {
    if (!confirm(`Reject "${m.question}"?`)) return;
    const res = await fetch(
      `/api/admin/prediction-markets/${m.id}/reject`,
      { method: "POST" }
    );
    if (res.ok) {
      refresh();
      return;
    }
    // A stale row (approved / bet on since the list loaded) is refused with
    // 409 STATUS_LOCKED — say why and reload so the row shows its real state.
    const body = (await res.json().catch(() => null)) as {
      message?: string;
    } | null;
    alert(body?.message ?? "Failed to reject market.");
    refresh();
  }
  async function remove(m: AdminMarket) {
    if (
      !confirm(
        `DELETE "${m.question}"? This wipes bets + engagements + history. Use only for genuine cleanup.`
      )
    )
      return;
    const res = await fetch(`/api/admin/prediction-markets/${m.id}`, {
      method: "DELETE",
    });
    if (res.ok) refresh();
  }

  const suggestedCount = markets.filter((m) => m.status === "SUGGESTED").length;

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300">
          Thesis Markets
          {suggestedCount > 0 && (
            <span className="ml-2 inline-flex items-center px-2 h-5 rounded-full bg-amber-500/15 border border-amber-400/45 text-amber-200 text-[10px] font-extrabold tracking-wider">
              {suggestedCount} pending
            </span>
          )}
        </h2>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="h-9 px-3 rounded-full bg-white text-black text-xs font-bold inline-flex items-center gap-1.5 hover:bg-ink-200 transition"
        >
          <Plus size={14} />
          New market
        </button>
      </div>

      <Card className="overflow-hidden">
        {/* Filter bar */}
        <div className="flex items-center gap-2 px-3 py-2 border-b border-ink-700/60 text-[11px]">
          <span className="text-ink-400 uppercase font-bold tracking-wider mr-1">
            Filter
          </span>
          {(["ALL", ...STATUSES] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setFilterStatus(s);
                setPage(0);
              }}
              className={
                "px-2 h-6 rounded-full font-bold uppercase tracking-wider transition " +
                (filterStatus === s
                  ? "bg-white text-black"
                  : "text-ink-300 hover:bg-ink-800")
              }
            >
              {s}
            </button>
          ))}
        </div>

        {/* Intentional horizontal scroller: the row grid needs ~624px and the
            Card above is `overflow-hidden` (not auto), so below ~680px the
            140px Actions column — approve / resolve / delete — was clipped
            away with no gesture able to reveal it. Never engages ≥680px. */}
        <div className="overflow-x-auto">
        {/* Table header */}
        <div className="grid min-w-[680px] grid-cols-[60px_1fr_120px_120px_100px_140px] gap-3 px-3 py-2 border-b border-ink-700/60 text-[10px] uppercase font-bold tracking-wider text-ink-400">
          <SortHeader
            label="#"
            active={sortKey === "marketNumber"}
            dir={sortDir}
            onClick={() => toggleSort("marketNumber")}
          />
          <span>Question</span>
          <SortHeader
            label="Category"
            active={sortKey === "category"}
            dir={sortDir}
            onClick={() => toggleSort("category")}
          />
          <SortHeader
            label="Status"
            active={sortKey === "status"}
            dir={sortDir}
            onClick={() => toggleSort("status")}
          />
          <SortHeader
            label="Volume"
            active={sortKey === "volume"}
            dir={sortDir}
            onClick={() => toggleSort("volume")}
          />
          <span className="text-right">Actions</span>
        </div>

        {/* Rows */}
        {loading ? (
          <div className="p-6 text-center text-ink-400">
            <Loader2 size={16} className="animate-spin inline" />
          </div>
        ) : pageMarkets.length === 0 ? (
          <div className="p-6 text-center text-ink-400 text-sm">
            No markets match this filter.
          </div>
        ) : (
          pageMarkets.map((m) => (
            <div
              key={m.id}
              className="grid min-w-[680px] grid-cols-[60px_1fr_120px_120px_100px_140px] gap-3 px-3 py-2.5 border-b border-ink-700/40 items-center text-[12px] hover:bg-ink-800/40 transition"
            >
              <span className="font-mono text-ink-300 tabular-nums">
                #{m.marketNumber ?? "—"}
              </span>
              <div className="min-w-0">
                <div className="font-bold text-white truncate">
                  {m.question}
                </div>
                <div className="text-[10px] text-ink-500 truncate">
                  {m.slug} · {m.marketType}
                </div>
              </div>
              <span className="text-ink-200 text-[11px]">{m.category}</span>
              <StatusPill status={m.status} />
              <span className="font-bold text-white tabular-nums">
                ${Number(m.volumeUsdc).toLocaleString(undefined, {
                  maximumFractionDigits: 0,
                })}
              </span>
              <div className="flex items-center justify-end gap-1">
                {m.status === "SUGGESTED" && (
                  <>
                    <button
                      type="button"
                      onClick={() => approve(m)}
                      title="Approve → OPEN"
                      className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 transition"
                    >
                      <Check size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => reject(m)}
                      title="Reject"
                      className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-rose-500/15 border border-rose-500/40 text-rose-300 hover:bg-rose-500/25 transition"
                    >
                      <X size={12} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setEditing(m)}
                  title="Edit"
                  className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition"
                >
                  <Pencil size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => remove(m)}
                  title="Delete"
                  className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-300 hover:bg-rose-500/15 hover:border-rose-400 hover:text-rose-300 transition"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))
        )}
        </div>

        {/* Pagination */}
        {pageCount > 1 && (
          <div className="flex items-center justify-between px-3 py-2 border-t border-ink-700/60 text-[11px]">
            <span className="text-ink-400">
              Page {page + 1} of {pageCount} · {filteredSorted.length} total
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="px-2 h-6 rounded text-ink-300 hover:bg-ink-800 disabled:opacity-40 transition"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={page >= pageCount - 1}
                onClick={() =>
                  setPage((p) => Math.min(pageCount - 1, p + 1))
                }
                className="px-2 h-6 rounded text-ink-300 hover:bg-ink-800 disabled:opacity-40 transition"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </Card>

      {(editing || creating) && (
        <MarketDrawer
          market={editing}
          onClose={() => {
            setEditing(null);
            setCreating(false);
          }}
          onSaved={() => {
            setEditing(null);
            setCreating(false);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function SortHeader({
  label,
  active,
  dir,
  onClick,
}: {
  label: string;
  active: boolean;
  dir: "asc" | "desc";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        "inline-flex items-center gap-0.5 text-left transition " +
        (active ? "text-white" : "hover:text-ink-200")
      }
    >
      {label}
      {active &&
        (dir === "asc" ? (
          <ChevronUp size={10} />
        ) : (
          <ChevronDown size={10} />
        ))}
    </button>
  );
}

function StatusPill({ status }: { status: string }) {
  const cfg: Record<string, { bg: string; text: string; border: string }> = {
    OPEN: {
      bg: "bg-emerald-500/15",
      text: "text-emerald-300",
      border: "border-emerald-500/40",
    },
    SUGGESTED: {
      bg: "bg-amber-500/15",
      text: "text-amber-300",
      border: "border-amber-500/40",
    },
    CLOSED: {
      bg: "bg-ink-700/40",
      text: "text-ink-200",
      border: "border-ink-600",
    },
    RESOLVED: {
      bg: "bg-blue-500/15",
      text: "text-blue-300",
      border: "border-blue-500/40",
    },
    REJECTED: {
      bg: "bg-rose-500/15",
      text: "text-rose-300",
      border: "border-rose-500/40",
    },
  };
  const c = cfg[status] ?? cfg.CLOSED;
  return (
    <span
      className={`inline-flex items-center px-2 h-5 rounded-full border text-[9px] font-extrabold uppercase tracking-wider ${c.bg} ${c.border} ${c.text}`}
    >
      {status}
    </span>
  );
}

/* ── Drawer (create + edit) ───────────────────────────────── */

function MarketDrawer({
  market,
  onClose,
  onSaved,
}: {
  market: AdminMarket | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = market != null;
  const [form, setForm] = useState(() => initialForm(market));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  function update<K extends keyof typeof form>(key: K, val: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: val }));
  }
  function updateOutcome(i: number, patch: Partial<AdminOutcome>) {
    setForm((f) => ({
      ...f,
      outcomes: f.outcomes.map((o, idx) => (idx === i ? { ...o, ...patch } : o)),
    }));
  }
  function addOutcome() {
    setForm((f) => ({
      ...f,
      outcomes: [
        ...f.outcomes,
        {
          label: "",
          order: f.outcomes.length,
          currentPrice: 0.5,
          volumeUsdc: 0,
        },
      ],
    }));
  }
  function removeOutcome(i: number) {
    setForm((f) => ({
      ...f,
      outcomes: f.outcomes.filter((_, idx) => idx !== i),
    }));
  }

  async function uploadImage() {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload/prediction-market", {
        method: "POST",
        body: fd,
      });
      if (!res.ok) throw new Error("Upload failed");
      const data = await res.json();
      if (data.publicUrl) update("imageUrl", data.publicUrl);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const payload = {
        slug: form.slug.trim(),
        question: form.question.trim(),
        description: form.description.trim(),
        imageUrl: form.imageUrl || null,
        category: form.category,
        marketType: form.marketType,
        status: form.status,
        closesAt: new Date(form.closesAt).toISOString(),
        resolvesAt: new Date(form.resolvesAt).toISOString(),
        liquidityUsdc: form.liquidityUsdc
          ? Number(form.liquidityUsdc)
          : null,
        diamondRewardBase: Number(form.diamondRewardBase) || 0,
        diamondRewardPerDollar: Number(form.diamondRewardPerDollar) || 0,
        outcomes: form.outcomes.map((o, i) => ({
          ...(o.id ? { id: o.id } : {}),
          label: o.label,
          order: i,
          currentPrice: Number(o.currentPrice),
          volumeUsdc: Number(o.volumeUsdc),
          sportsTeamName: o.sportsTeamName ?? null,
          sportsTeamLogoUrl: o.sportsTeamLogoUrl ?? null,
          sportsTeamColorHex: o.sportsTeamColorHex ?? null,
        })),
      };
      const url = isEdit
        ? `/api/admin/prediction-markets/${market!.id}`
        : "/api/admin/prediction-markets";
      const res = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.message || data.error || `Save failed (${res.status})`
        );
      }
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-3xl max-h-[92vh] rounded-2xl border border-ink-600 bg-ink-950 shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-ink-700/60 shrink-0">
          <div>
            <h3 className="text-sm font-extrabold text-white">
              {isEdit ? "Edit market" : "Create market"}
            </h3>
            {isEdit && market?.marketNumber != null && (
              <span className="text-[11px] text-ink-400 font-mono">
                #{market.marketNumber} · auto-assigned, read-only
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-300 hover:text-white transition"
          >
            <X size={14} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 text-[12px]">
              {error}
            </div>
          )}

          {/* Identity */}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Slug (URL identifier)">
              <Input
                value={form.slug}
                onChange={(e) => update("slug", e.target.value)}
                placeholder="my-market-slug"
                required
              />
            </Field>
            <Field label="Status">
              <select
                value={form.status}
                onChange={(e) => update("status", e.target.value)}
                className="w-full h-10 rounded-xl bg-ink-900 border border-ink-600 px-3 text-sm text-white"
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field label="Question">
            <Input
              value={form.question}
              onChange={(e) => update("question", e.target.value)}
              placeholder="Will X happen by Y?"
              required
            />
          </Field>

          <Field label="Description">
            <Textarea
              value={form.description}
              onChange={(e) => update("description", e.target.value)}
              placeholder="Resolution criteria..."
              rows={3}
              required
            />
          </Field>

          {/* Taxonomy */}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Category">
              <select
                value={form.category}
                onChange={(e) => update("category", e.target.value)}
                className="w-full h-10 rounded-xl bg-ink-900 border border-ink-600 px-3 text-sm text-white"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Market type">
              <select
                value={form.marketType}
                onChange={(e) => update("marketType", e.target.value)}
                className="w-full h-10 rounded-xl bg-ink-900 border border-ink-600 px-3 text-sm text-white"
              >
                {MARKET_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {/* Lifecycle dates */}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Closes at">
              <input
                type="datetime-local"
                value={form.closesAt}
                onChange={(e) => update("closesAt", e.target.value)}
                className="w-full h-10 rounded-xl bg-ink-900 border border-ink-600 px-3 text-sm text-white"
                required
              />
            </Field>
            <Field label="Resolves at">
              <input
                type="datetime-local"
                value={form.resolvesAt}
                onChange={(e) => update("resolvesAt", e.target.value)}
                className="w-full h-10 rounded-xl bg-ink-900 border border-ink-600 px-3 text-sm text-white"
                required
              />
            </Field>
          </div>

          {/* Reward config */}
          <div className="grid grid-cols-3 gap-3">
            <Field label="Liquidity USDC">
              <Input
                type="number"
                step="any"
                value={form.liquidityUsdc}
                onChange={(e) => update("liquidityUsdc", e.target.value)}
                placeholder="0"
              />
            </Field>
            <Field label="Diamond reward base">
              <Input
                type="number"
                step="1"
                value={form.diamondRewardBase}
                onChange={(e) => update("diamondRewardBase", e.target.value)}
                placeholder="0"
              />
            </Field>
            <Field label="Diamonds per $1 bet">
              <Input
                type="number"
                step="0.01"
                value={form.diamondRewardPerDollar}
                onChange={(e) =>
                  update("diamondRewardPerDollar", e.target.value)
                }
                placeholder="0"
              />
            </Field>
          </div>
          <div className="text-[11px] text-ink-500 -mt-2">
            A $50 bet earns{" "}
            {(Number(form.diamondRewardBase) || 0) +
              (Number(form.diamondRewardPerDollar) || 0) * 50}{" "}
            diamonds on this market.
          </div>

          {/* Image upload */}
          <Field label="Background image">
            <div className="flex items-center gap-3">
              {form.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={form.imageUrl}
                  alt=""
                  className="h-16 w-16 rounded-lg object-cover border border-ink-600"
                />
              ) : (
                <div className="h-16 w-16 rounded-lg border border-dashed border-ink-600 inline-flex items-center justify-center text-ink-500">
                  <Camera size={20} />
                </div>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                onChange={uploadImage}
                className="text-[12px] text-ink-300"
              />
              {uploading && (
                <Loader2 size={14} className="animate-spin text-ink-400" />
              )}
              {form.imageUrl && (
                <button
                  type="button"
                  onClick={() => update("imageUrl", "")}
                  className="text-[11px] text-ink-400 hover:text-rose-300"
                >
                  Clear
                </button>
              )}
            </div>
          </Field>

          {/* Outcomes */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] uppercase font-bold tracking-wider text-ink-300">
                Outcomes
              </span>
              <button
                type="button"
                onClick={addOutcome}
                className="text-[11px] text-blue-300 hover:text-blue-200 inline-flex items-center gap-1"
              >
                <Plus size={12} /> Add outcome
              </button>
            </div>
            <div className="space-y-2">
              {form.outcomes.map((o, i) => (
                <div
                  key={i}
                  className="grid grid-cols-[1fr_90px_90px_28px] gap-2 items-center"
                >
                  <Input
                    value={o.label}
                    onChange={(e) =>
                      updateOutcome(i, { label: e.target.value })
                    }
                    placeholder={`Outcome ${i + 1}`}
                  />
                  <Input
                    type="number"
                    step="0.01"
                    value={String(o.currentPrice)}
                    onChange={(e) =>
                      updateOutcome(i, { currentPrice: e.target.value })
                    }
                    placeholder="Price"
                  />
                  <Input
                    type="number"
                    step="any"
                    value={String(o.volumeUsdc)}
                    onChange={(e) =>
                      updateOutcome(i, { volumeUsdc: e.target.value })
                    }
                    placeholder="Vol"
                  />
                  <button
                    type="button"
                    onClick={() => removeOutcome(i)}
                    disabled={form.outcomes.length <= 2}
                    title={
                      form.outcomes.length <= 2
                        ? "Must have at least 2 outcomes"
                        : "Remove"
                    }
                    className="h-9 w-9 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-300 hover:bg-rose-500/15 hover:border-rose-400 hover:text-rose-300 disabled:opacity-40 disabled:cursor-not-allowed transition"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-ink-700/60 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3 h-9 rounded-full text-sm text-ink-300 hover:text-white transition"
          >
            Cancel
          </button>
          <Button type="submit" disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                Saving…
              </>
            ) : isEdit ? (
              "Save changes"
            ) : (
              "Create market"
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="block text-[10px] uppercase font-bold tracking-wider text-ink-400">
        {label}
      </span>
      {children}
    </label>
  );
}

function initialForm(market: AdminMarket | null) {
  if (!market) {
    const now = new Date();
    const closes = new Date(now.getTime() + 30 * 86_400_000);
    const resolves = new Date(now.getTime() + 31 * 86_400_000);
    return {
      slug: "",
      question: "",
      description: "",
      imageUrl: "" as string,
      category: "GENERAL" as string,
      marketType: "BINARY" as string,
      status: "OPEN" as string,
      closesAt: toDatetimeLocal(closes),
      resolvesAt: toDatetimeLocal(resolves),
      liquidityUsdc: "" as string,
      diamondRewardBase: "" as string,
      diamondRewardPerDollar: "" as string,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.5, volumeUsdc: 0 },
        { label: "No", order: 1, currentPrice: 0.5, volumeUsdc: 0 },
      ] as AdminOutcome[],
    };
  }
  return {
    slug: market.slug,
    question: market.question,
    description: market.description,
    imageUrl: market.imageUrl ?? "",
    category: market.category,
    marketType: market.marketType,
    status: market.status,
    closesAt: toDatetimeLocal(new Date(market.closesAt)),
    resolvesAt: toDatetimeLocal(new Date(market.resolvesAt)),
    liquidityUsdc: market.liquidityUsdc ?? "",
    diamondRewardBase: String(market.diamondRewardBase),
    diamondRewardPerDollar: market.diamondRewardPerDollar,
    outcomes: market.outcomes.map((o) => ({
      id: o.id,
      label: o.label,
      order: o.order,
      currentPrice: o.currentPrice,
      volumeUsdc: o.volumeUsdc,
      sportsTeamName: o.sportsTeamName,
      sportsTeamLogoUrl: o.sportsTeamLogoUrl,
      sportsTeamColorHex: o.sportsTeamColorHex,
    })),
  };
}

function toDatetimeLocal(d: Date): string {
  // datetime-local expects "YYYY-MM-DDTHH:mm" in LOCAL time.
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

"use client";

// Admin-side manager for Max AI's Core Lore.
//
// Owns three concerns:
//   1. List view — filterable / searchable rows showing every lore
//      entry (active + retired), with quick-toggle buttons for the
//      `isActive` and `pinned` flags so the admin can curate without
//      opening the full editor.
//   2. Editor — inline form on the SAME page (no modal) for create
//      and update flows. Single source of truth for the field shape.
//   3. Stats + invalidation — surfaces "X active / Y total" so the
//      admin sees at a glance how much lore is feeding Max, and
//      shows a soft "cache refresh window" hint so they understand
//      changes take ~30s to reach every serverless instance.
//
// Wire format: hits the admin CRUD routes under /api/admin/max-lore.
// Optimistic updates: NO — the operations are infrequent and the
// round-trip is cheap; a real server-confirmed refresh after each
// write is plenty fast and avoids the rollback complexity.

import { useEffect, useMemo, useState } from "react";
import {
  Plus,
  Loader2,
  Search,
  Pin,
  PinOff,
  Eye,
  EyeOff,
  Pencil,
  Trash2,
  Save,
  X,
  Tag,
  ExternalLink,
  CalendarClock,
  ChevronDown,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input, Textarea } from "@/components/ui/Input";
import { cn } from "@/lib/utils";
// Import from the client-safe types module — NOT from `./lore`
// directly, which pulls in Prisma via the cache layer and would
// break the client bundle. The split exists specifically so this
// `"use client"` component can use the category metadata without
// dragging server-only modules into the browser.
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  type MaxLoreCategory,
} from "@/lib/max/lore-types";

/* ─── Types — mirror the API response shape ────────────────────── */

interface LoreEntry {
  id: string;
  title: string;
  content: string;
  category: MaxLoreCategory;
  tags: string[];
  priority: number;
  isActive: boolean;
  pinned: boolean;
  sourceUrl: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Editor form state. Mirrors LoreEntry minus the server-managed
 *  fields (id, createdAt, updatedAt). `expiresAt` is a yyyy-mm-dd
 *  string in the form (the input is `type="date"`) and converted to
 *  ISO on submit. */
interface EditorForm {
  title: string;
  content: string;
  category: MaxLoreCategory;
  tagsInput: string; // free-text "tag1, tag2" input — split on save
  priority: number;
  isActive: boolean;
  pinned: boolean;
  sourceUrl: string;
  expiresAt: string;
}

const EMPTY_FORM: EditorForm = {
  title: "",
  content: "",
  category: "GENERAL",
  tagsInput: "",
  priority: 0,
  isActive: true,
  pinned: false,
  sourceUrl: "",
  expiresAt: "",
};

function entryToForm(e: LoreEntry): EditorForm {
  return {
    title: e.title,
    content: e.content,
    category: e.category,
    tagsInput: e.tags.join(", "),
    priority: e.priority,
    isActive: e.isActive,
    pinned: e.pinned,
    sourceUrl: e.sourceUrl ?? "",
    expiresAt: e.expiresAt ? e.expiresAt.slice(0, 10) : "",
  };
}

/* ─── Component ─────────────────────────────────────────────────── */

export function MaxLoreManager() {
  const [entries, setEntries] = useState<LoreEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<
    MaxLoreCategory | "ALL"
  >("ALL");
  // editorState: null = closed; "new" = create form; { id } = edit form.
  const [editorState, setEditorState] = useState<
    null | { mode: "new" } | { mode: "edit"; id: string }
  >(null);
  const [form, setForm] = useState<EditorForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* ─── Loaders ─────────────────────────────────────────────────── */

  // Loader is wrapped in try/catch/finally so `loading` ALWAYS
  // resolves — previously a fetch / JSON parse failure would reject
  // out to the parent useEffect and leave the spinner spinning
  // forever, because React's useEffect doesn't surface async
  // rejections to the component. The new structure guarantees that
  // every path through this function (success, HTTP error, network
  // error, malformed body) ends with `setLoading(false)` AND a
  // user-visible state — either entries populated or `error` set.
  async function refresh() {
    setError(null);
    try {
      const params = new URLSearchParams();
      if (categoryFilter !== "ALL") params.set("category", categoryFilter);
      if (query.trim()) params.set("q", query.trim());
      const url = `/api/admin/max-lore?${params.toString()}`;
      // eslint-disable-next-line no-console
      console.log("[MaxLoreManager] GET", url);
      const res = await fetch(url, { cache: "no-store" });
      // eslint-disable-next-line no-console
      console.log("[MaxLoreManager] response status", res.status);
      if (!res.ok) {
        // Try to extract a friendly error from the API body. Falls
        // back to the raw status code when the body isn't JSON.
        let detail = `HTTP ${res.status}`;
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson?.error) detail = errJson.error;
        } catch {
          /* body wasn't JSON — keep the status-code fallback */
        }
        setError(`Couldn't load lore — ${detail}`);
        return; // finally still runs
      }
      const data = (await res.json()) as { entries: LoreEntry[] };
      setEntries(data.entries ?? []);
    } catch (err) {
      // Network error, JSON parse failure on a 2xx body, anything
      // else thrown above — log to console for debugging and
      // surface a friendly message in the UI so the user isn't
      // staring at a spinner forever.
      const msg = err instanceof Error ? err.message : String(err);
      // eslint-disable-next-line no-console
      console.error("[MaxLoreManager] refresh failed:", err);
      setError(`Couldn't load lore — ${msg}`);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line no-console
    console.log("[MaxLoreManager] mounted / categoryFilter changed");
    refresh();
    // Refresh whenever the filter changes. Search is debounced via
    // the effect's natural dependency tracking — typing is cheap
    // enough that a 200ms debounce isn't worth the closure overhead
    // for an admin-only surface.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryFilter]);

  // Refresh on search-input commit (Enter or blur) rather than on
  // every keystroke. Avoids hammering the API for the trailing
  // characters of a phrase the admin is still typing.
  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    refresh();
  }

  /* ─── Stats ───────────────────────────────────────────────────── */

  const stats = useMemo(() => {
    const total = entries.length;
    const active = entries.filter((e) => e.isActive).length;
    const pinned = entries.filter((e) => e.pinned && e.isActive).length;
    const expired = entries.filter(
      (e) => e.expiresAt && new Date(e.expiresAt) < new Date()
    ).length;
    return { total, active, pinned, expired };
  }, [entries]);

  /* ─── Editor open / close ─────────────────────────────────────── */

  function openNew() {
    setForm(EMPTY_FORM);
    setEditorState({ mode: "new" });
    setError(null);
  }
  function openEdit(entry: LoreEntry) {
    setForm(entryToForm(entry));
    setEditorState({ mode: "edit", id: entry.id });
    setError(null);
  }
  function closeEditor() {
    setEditorState(null);
    setError(null);
  }

  /* ─── Save (create or update) ─────────────────────────────────── */

  async function save() {
    if (!editorState) return;
    setError(null);
    if (!form.title.trim()) {
      setError("Title is required.");
      return;
    }
    if (!form.content.trim()) {
      setError("Content is required.");
      return;
    }
    setSaving(true);
    try {
      const tags = form.tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const expiresAt = form.expiresAt
        ? new Date(`${form.expiresAt}T00:00:00Z`).toISOString()
        : null;
      const payload = {
        title: form.title.trim(),
        content: form.content.trim(),
        category: form.category,
        tags,
        priority: form.priority,
        isActive: form.isActive,
        pinned: form.pinned,
        sourceUrl: form.sourceUrl.trim() || null,
        expiresAt,
      };
      const url =
        editorState.mode === "new"
          ? "/api/admin/max-lore"
          : `/api/admin/max-lore/${editorState.id}`;
      const method = editorState.mode === "new" ? "POST" : "PATCH";
      const res = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to save.");
      }
      setEditorState(null);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  /* ─── Inline toggles + delete ─────────────────────────────────── */

  async function patchEntry(id: string, payload: Partial<LoreEntry>) {
    setError(null);
    // Optimistic-style local update: flip the local row immediately
    // so the toggle feels snappy. Refresh from server afterwards in
    // case the server rejected (the visual will snap back).
    setEntries((prev) =>
      prev.map((e) => (e.id === id ? { ...e, ...payload } : e))
    );
    const res = await fetch(`/api/admin/max-lore/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      setError("Update failed. Reloading.");
      await refresh();
    }
  }

  async function deleteEntry(id: string) {
    if (
      !confirm(
        "Hard-delete this entry? Use 'Retire' (toggle Active off) instead if you might want it back."
      )
    )
      return;
    const before = entries;
    setEntries((prev) => prev.filter((e) => e.id !== id));
    const res = await fetch(`/api/admin/max-lore/${id}`, { method: "DELETE" });
    if (!res.ok) {
      setError("Delete failed. Restoring.");
      setEntries(before);
    }
  }

  /* ─── Filtered list (client-side) ─────────────────────────────── */
  // The API already filters by category + query, but we re-apply
  // here so the "instant" search (typing without pressing Enter)
  // narrows the visible rows without a roundtrip. Server-side filter
  // is the source of truth on Enter; client filter is the immediate
  // visual.
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.content.toLowerCase().includes(q) ||
        e.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [entries, query]);

  /* ─── Render ──────────────────────────────────────────────────── */

  return (
    <div className="mt-5 space-y-4">
      {/* Top-level error banner — surfaces load / patch / delete
          failures when the editor isn't open. Without this, a
          failed refresh() would set `error` but the user would
          never see it (the editor's inline error block is only
          rendered when the editor is open). Distinct from the
          empty-state Card below: this fires only when something
          actually went wrong. */}
      {error && !editorState && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/[0.06] px-4 py-3 text-xs text-red-200 flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <div className="font-bold text-red-100 mb-0.5">
              Lore failed to load
            </div>
            <div className="text-red-200/90 break-words">{error}</div>
            <div className="text-red-300/60 mt-1">
              Check the browser console for details, or click Reload
              to retry.
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              refresh();
            }}
            className="shrink-0 text-[11px] uppercase tracking-wider font-bold px-2.5 py-1 rounded-full border border-red-400/55 text-red-100 hover:bg-red-500/10 transition"
          >
            Reload
          </button>
        </div>
      )}

      {/* ── Stats row ──────────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <StatTile label="Total" value={stats.total} />
        <StatTile label="Active" value={stats.active} accent="green" />
        <StatTile label="Pinned" value={stats.pinned} accent="amber" />
        <StatTile label="Expired" value={stats.expired} accent="red" />
      </div>

      {/* ── Toolbar ────────────────────────────────────────────── */}
      <Card className="p-3 space-y-3">
        <div className="flex items-center gap-2">
          <form
            onSubmit={handleSearchSubmit}
            className="flex-1 flex items-center gap-2"
          >
            <div className="relative flex-1">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search lore — title, body, tags…"
                className="pl-8"
                aria-label="Search lore"
              />
            </div>
          </form>
          <Button
            onClick={openNew}
            className="shrink-0 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus size={14} />
            New entry
          </Button>
        </div>

        {/* Category filter chips — "All" plus one chip per category.
            Active chip gets the matrix-green chrome to telegraph
            "this is the active filter". */}
        <div className="flex flex-wrap gap-1.5">
          <FilterChip
            label="All"
            active={categoryFilter === "ALL"}
            onClick={() => setCategoryFilter("ALL")}
          />
          {ALL_CATEGORIES.map((c) => (
            <FilterChip
              key={c}
              label={CATEGORY_META[c].label}
              active={categoryFilter === c}
              onClick={() => setCategoryFilter(c)}
            />
          ))}
        </div>
      </Card>

      {/* ── Editor — inline above the list when open ───────────── */}
      {editorState && (
        <LoreEditor
          mode={editorState.mode}
          form={form}
          setForm={setForm}
          onCancel={closeEditor}
          onSave={save}
          saving={saving}
          error={error}
        />
      )}

      {/* ── List ───────────────────────────────────────────────── */}
      {loading ? (
        <div className="py-12 flex items-center justify-center text-ink-400">
          <Loader2 size={16} className="animate-spin mr-2" />
          Loading lore…
        </div>
      ) : visible.length === 0 ? (
        <Card className="py-10 px-6 text-center">
          <div className="text-sm text-ink-300">
            {entries.length === 0
              ? "No lore yet. Click “New entry” to teach Maxx his first fact."
              : "No entries match the current filters."}
          </div>
        </Card>
      ) : (
        <div className="space-y-2">
          {visible.map((entry) => (
            <LoreRow
              key={entry.id}
              entry={entry}
              onEdit={() => openEdit(entry)}
              onToggleActive={() =>
                patchEntry(entry.id, { isActive: !entry.isActive })
              }
              onTogglePinned={() =>
                patchEntry(entry.id, { pinned: !entry.pinned })
              }
              onDelete={() => deleteEntry(entry.id)}
            />
          ))}
        </div>
      )}

      {/* Cache-refresh hint — sets correct expectations about
          propagation lag. Quiet at the bottom of the page so it
          doesn't compete with the editor or list. */}
      <p className="text-[11px] text-ink-500 text-center pt-2">
        Edits propagate to live chat within ~30 seconds across all
        serverless instances.
      </p>
    </div>
  );
}

/* ─── Sub-components ──────────────────────────────────────────── */

function StatTile({
  label,
  value,
  accent,
}: {
  label: string;
  value: number;
  accent?: "green" | "amber" | "red";
}) {
  const tone =
    accent === "green"
      ? "text-green-300"
      : accent === "amber"
        ? "text-amber-300"
        : accent === "red"
          ? "text-red-300"
          : "text-white";
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-900/40 px-3 py-2.5">
      <div className="text-[10px] uppercase tracking-widest font-bold text-ink-400">
        {label}
      </div>
      <div className={cn("text-lg font-extrabold tabular-nums", tone)}>
        {value.toLocaleString()}
      </div>
    </div>
  );
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "text-[11px] uppercase tracking-wider font-bold px-2.5 py-1 rounded-full border transition",
        active
          ? "border-green-400 text-green-300 bg-green-500/10"
          : "border-ink-600 text-ink-300 hover:bg-ink-800/40"
      )}
      style={
        active
          ? {
              textShadow: "0 0 4px rgba(74, 222, 128, 0.6)",
              boxShadow: "0 0 5px rgba(74, 222, 128, 0.25)",
            }
          : undefined
      }
    >
      {label}
    </button>
  );
}

function LoreRow({
  entry,
  onEdit,
  onToggleActive,
  onTogglePinned,
  onDelete,
}: {
  entry: LoreEntry;
  onEdit: () => void;
  onToggleActive: () => void;
  onTogglePinned: () => void;
  onDelete: () => void;
}) {
  const expired = !!entry.expiresAt && new Date(entry.expiresAt) < new Date();
  const inactive = !entry.isActive || expired;
  return (
    <Card
      className={cn(
        "p-3 transition",
        inactive && "opacity-60",
        entry.pinned && entry.isActive && "ring-1 ring-amber-300/40"
      )}
    >
      <div className="flex items-start gap-3">
        {/* Left — category pill + title + content preview */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <span className="text-[10px] uppercase tracking-widest font-bold text-green-300 px-1.5 py-px rounded-full border border-green-500/50 bg-green-500/5 leading-none">
              {CATEGORY_META[entry.category].label}
            </span>
            {entry.pinned && entry.isActive && (
              <span
                className="text-[10px] uppercase tracking-widest font-bold text-amber-200 inline-flex items-center gap-1 leading-none"
                title="Pinned — always included in Maxx's prompt"
              >
                <Pin size={10} />
                Pinned
              </span>
            )}
            {!entry.isActive && (
              <span className="text-[10px] uppercase tracking-widest font-bold text-ink-400 leading-none">
                Retired
              </span>
            )}
            {expired && entry.isActive && (
              <span
                className="text-[10px] uppercase tracking-widest font-bold text-red-300 leading-none"
                title="Expired — auto-excluded from Maxx's prompt"
              >
                Expired
              </span>
            )}
            {entry.priority !== 0 && (
              <span
                className="text-[10px] tabular-nums text-ink-400"
                title="Priority (higher = included sooner under token pressure)"
              >
                p:{entry.priority > 0 ? `+${entry.priority}` : entry.priority}
              </span>
            )}
          </div>
          <div className="text-sm font-bold text-white truncate">
            {entry.title}
          </div>
          <p className="text-xs text-ink-300 mt-0.5 line-clamp-2 leading-snug">
            {entry.content}
          </p>
          {/* Tags + meta row */}
          {(entry.tags.length > 0 ||
            entry.sourceUrl ||
            entry.expiresAt) && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-400">
              {entry.tags.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Tag size={10} />
                  {entry.tags.join(", ")}
                </span>
              )}
              {entry.sourceUrl && (
                <a
                  href={entry.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 hover:text-white transition"
                >
                  <ExternalLink size={10} />
                  Source
                </a>
              )}
              {entry.expiresAt && (
                <span className="inline-flex items-center gap-1">
                  <CalendarClock size={10} />
                  Expires {entry.expiresAt.slice(0, 10)}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right — quick-action toolbar. Compact icon buttons so
            the row stays a single visual block. */}
        <div className="shrink-0 flex items-center gap-1">
          <IconButton
            label={entry.pinned ? "Unpin" : "Pin"}
            onClick={onTogglePinned}
            active={entry.pinned}
            tone="amber"
          >
            {entry.pinned ? <PinOff size={14} /> : <Pin size={14} />}
          </IconButton>
          <IconButton
            label={entry.isActive ? "Retire" : "Reactivate"}
            onClick={onToggleActive}
            active={entry.isActive}
            tone="green"
          >
            {entry.isActive ? <Eye size={14} /> : <EyeOff size={14} />}
          </IconButton>
          <IconButton label="Edit" onClick={onEdit}>
            <Pencil size={14} />
          </IconButton>
          <IconButton label="Delete" onClick={onDelete} tone="red">
            <Trash2 size={14} />
          </IconButton>
        </div>
      </div>
    </Card>
  );
}

function IconButton({
  label,
  onClick,
  active,
  tone,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  tone?: "green" | "amber" | "red";
  children: React.ReactNode;
}) {
  const toneClasses =
    tone === "green"
      ? active
        ? "text-green-300 border-green-500/55 bg-green-500/10"
        : "text-ink-300 hover:text-green-300"
      : tone === "amber"
        ? active
          ? "text-amber-200 border-amber-300/55 bg-amber-300/10"
          : "text-ink-300 hover:text-amber-200"
        : tone === "red"
          ? "text-ink-300 hover:text-red-300"
          : "text-ink-300 hover:text-white";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "h-8 w-8 rounded-full border border-ink-700 inline-flex items-center justify-center transition hover:bg-ink-800/50",
        toneClasses
      )}
    >
      {children}
    </button>
  );
}

function LoreEditor({
  mode,
  form,
  setForm,
  onCancel,
  onSave,
  saving,
  error,
}: {
  mode: "new" | "edit";
  form: EditorForm;
  setForm: (next: EditorForm) => void;
  onCancel: () => void;
  onSave: () => void;
  saving: boolean;
  error: string | null;
}) {
  // Local helper — set a single field without losing the rest.
  function setField<K extends keyof EditorForm>(key: K, value: EditorForm[K]) {
    setForm({ ...form, [key]: value });
  }

  return (
    <Card
      className="p-4 space-y-3 ring-1 ring-green-500/40"
      style={{
        boxShadow:
          "0 0 12px rgba(74, 222, 128, 0.15), inset 0 0 18px rgba(74, 222, 128, 0.05)",
      }}
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-extrabold uppercase tracking-widest text-green-300">
          {mode === "new" ? "New lore entry" : "Edit lore entry"}
        </h3>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close editor"
          className="h-7 w-7 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-300"
        >
          <X size={14} />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {/* Title spans 2/3; category gets 1/3 on wide screens. */}
        <div className="sm:col-span-2">
          <Label>Title</Label>
          <Input
            value={form.title}
            onChange={(e) => setField("title", e.target.value)}
            placeholder="e.g. $DOGE2 raise — outcome & lessons"
            maxLength={200}
          />
        </div>
        <div>
          <Label>Category</Label>
          <div className="relative">
            <select
              value={form.category}
              onChange={(e) =>
                setField("category", e.target.value as MaxLoreCategory)
              }
              className="h-11 w-full appearance-none rounded-xl bg-ink-800 border border-ink-600 px-3 pr-9 text-white focus:outline-none focus:border-white transition"
            >
              {ALL_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_META[c].label}
                </option>
              ))}
            </select>
            <ChevronDown
              size={14}
              className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-400"
            />
          </div>
        </div>
      </div>

      <div>
        <Label>Content</Label>
        <Textarea
          rows={6}
          value={form.content}
          onChange={(e) => setField("content", e.target.value)}
          placeholder="Tell Maxx the fact in plain language. Markdown is fine. Keep entries self-contained — Maxx may include any single entry in isolation."
          maxLength={8000}
        />
        <div className="mt-1 text-[10px] text-ink-500 text-right tabular-nums">
          {form.content.length.toLocaleString()} / 8,000
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label>Tags (comma-separated)</Label>
          <Input
            value={form.tagsInput}
            onChange={(e) => setField("tagsInput", e.target.value)}
            placeholder="e.g. $DOGE2, season-1, presale-outcome"
          />
        </div>
        <div>
          <Label>Source URL (optional)</Label>
          <Input
            value={form.sourceUrl}
            onChange={(e) => setField("sourceUrl", e.target.value)}
            placeholder="https://… (audit link back to origin)"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <Label>Priority</Label>
          <Input
            type="number"
            min={-100}
            max={100}
            step={1}
            value={String(form.priority)}
            onChange={(e) =>
              setField("priority", Number(e.target.value) || 0)
            }
          />
          <p className="text-[10px] text-ink-500 mt-1 leading-snug">
            Higher = included first under token pressure. Default 0.
          </p>
        </div>
        <div>
          <Label>Expires (optional)</Label>
          <input
            type="date"
            value={form.expiresAt}
            onChange={(e) => setField("expiresAt", e.target.value)}
            className="h-11 w-full rounded-xl bg-ink-800 border border-ink-600 px-3 text-white focus:outline-none focus:border-white transition"
          />
          <p className="text-[10px] text-ink-500 mt-1 leading-snug">
            Auto-excluded from Maxx's prompt after this date.
          </p>
        </div>
        <div className="flex flex-col gap-2 pt-1">
          <ToggleRow
            label="Active"
            sub="Inactive entries stay in the table but don't reach Maxx."
            value={form.isActive}
            onChange={(v) => setField("isActive", v)}
          />
          <ToggleRow
            label="Pinned"
            sub="Always included in Maxx's prompt, regardless of budget."
            value={form.pinned}
            onChange={(v) => setField("pinned", v)}
          />
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/5 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="h-10 px-4 rounded-full border border-ink-600 text-white text-sm font-semibold hover:bg-ink-800 disabled:opacity-60"
        >
          Cancel
        </button>
        <Button
          onClick={onSave}
          disabled={saving}
          className="inline-flex items-center gap-1.5"
        >
          {saving ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              Saving…
            </>
          ) : (
            <>
              <Save size={14} />
              {mode === "new" ? "Create entry" : "Save changes"}
            </>
          )}
        </Button>
      </div>
    </Card>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5">
      {children}
    </div>
  );
}

function ToggleRow({
  label,
  sub,
  value,
  onChange,
}: {
  label: string;
  sub: string;
  value: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-2 cursor-pointer">
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 mt-0.5 accent-green-400"
      />
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold text-white leading-tight">
          {label}
        </div>
        <div className="text-[10px] text-ink-400 leading-snug">{sub}</div>
      </div>
    </label>
  );
}

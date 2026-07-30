"use client";

// Founder-only manager for org-checkout discount codes: create, edit every
// field in place, pause/resume, delete, search/filter, and read per-code
// redemption analytics.
//
// HONEST STATE: percentage codes are fully live today. Fixed-dollar amounts,
// internal labels, per-user caps and the redemption ledger that powers the
// analytics all live in a schema upgrade that is still awaiting the founder's
// migration approval. The API reports that as `provisioned` (or a 503
// NOT_PROVISIONED), and this UI gates exactly those controls on it and shows
// "—" instead of inventing numbers. Everything the current columns support
// keeps working either way.
//
// Dollar amounts are typed in dollars and always sent as integer CENTS.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  DollarSign,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Percent,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils";

type DiscountKindKey = "PERCENT" | "FIXED";

interface DiscountCode {
  id: string;
  code: string;
  percentOff: number;
  active: boolean;
  maxRedemptions: number | null;
  redemptionCount: number;
  expiresAt: string | null;
  note: string | null;
  createdAt: string;
  createdBy: { username: string };
  // Columns from the pending upgrade — undefined on an un-migrated
  // deployment, so every read goes through kindOf()/?? fallbacks.
  kind?: DiscountKindKey;
  amountOffCents?: number | null;
  label?: string | null;
  maxPerUser?: number | null;
}

interface DiscountStats {
  redemptions: number;
  totalDiscountCents: number;
  lastRedeemedAt: string | null;
  byChannel: { stripe: number; usdc: number };
}

type StatusFilter = "all" | "live" | "paused";
type KindFilter = "all" | DiscountKindKey;
type LimitMode = "unlimited" | "once" | "count";
type FieldKey =
  | "code"
  | "percent"
  | "amount"
  | "max"
  | "perUser"
  | "expiry"
  | "note"
  | "label";

// Mirrors of the server-side zod bounds — keep in step with
// src/app/api/admin/org-discount-codes/route.ts.
const MAX_REDEMPTIONS = 1_000_000;
const MAX_PER_USER = 1_000;
const MAX_FIXED_CENTS = 10_000_000;
const NOTE_MAX = 280;
const LABEL_MAX = 60;

const PENDING_HINT = "Needs the pending discount schema upgrade.";

const INPUT =
  "h-10 w-full rounded-full bg-ink-800 border border-ink-600 px-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white transition disabled:opacity-40 disabled:cursor-not-allowed";
const INPUT_BAD = "border-red-500/70 focus:border-red-400";
const LABEL_CLS =
  "text-[11px] uppercase tracking-wider text-ink-400 font-bold mb-1.5 block";

export function OrgDiscountCodeManager() {
  const [codes, setCodes] = useState<DiscountCode[]>([]);
  const [stats, setStats] = useState<Record<string, DiscountStats>>({});
  const [totals, setTotals] = useState<DiscountStats | null>(null);
  const [provisioned, setProvisioned] = useState(false);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Search + filters
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");

  // One form serves both create and edit — `editingId` non-null means the
  // form is bound to that row, which also gets highlighted in the table.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fCode, setFCode] = useState("");
  const [fKind, setFKind] = useState<DiscountKindKey>("PERCENT");
  const [fPercent, setFPercent] = useState("25");
  const [fAmount, setFAmount] = useState("");
  const [fLabel, setFLabel] = useState("");
  const [fNote, setFNote] = useState("");
  const [fExpiry, setFExpiry] = useState("");
  const [fLimitMode, setFLimitMode] = useState<LimitMode>("unlimited");
  const [fMax, setFMax] = useState("");
  const [fPerUser, setFPerUser] = useState("");
  const [fPaused, setFPaused] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<FieldKey, string>>
  >({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/org-discount-codes", {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(humanizeError(data.error, res.status));
      const rows: DiscountCode[] = data.codes ?? [];
      setCodes(rows);
      setListError(null);
      // The list route may already carry the upgrade payload. If it doesn't,
      // fall back to sniffing a new column, then probe the analytics route.
      const listProvisioned =
        typeof data.provisioned === "boolean"
          ? data.provisioned
          : rows.some((c) => c.kind !== undefined);
      setProvisioned(listProvisioned);
      const inlineStats = normalizeStats(data.stats ?? data.perCode);
      if (inlineStats) {
        setStats(inlineStats);
        setTotals(readStats(data.totals));
      } else {
        await loadAnalytics();
      }
    } catch (e) {
      setListError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);

  // A 503 NOT_PROVISIONED (migration pending) and a 404 (route not deployed
  // yet) mean the same thing here: there are no honest numbers to show. Both
  // degrade to empty rather than surfacing an error — the list, create, pause
  // and delete paths do not depend on this call.
  async function loadAnalytics() {
    try {
      const res = await fetch("/api/admin/org-discount-codes/analytics", {
        cache: "no-store",
      });
      if (!res.ok) {
        setStats({});
        setTotals(null);
        return;
      }
      const data = await res.json();
      if (data.provisioned === false) {
        setStats({});
        setTotals(null);
        return;
      }
      setStats(normalizeStats(data.stats ?? data.perCode) ?? {});
      setTotals(readStats(data.totals));
      setProvisioned(true);
    } catch {
      setStats({});
      setTotals(null);
    }
  }

  function resetForm() {
    setEditingId(null);
    setFCode("");
    setFKind("PERCENT");
    setFPercent("25");
    setFAmount("");
    setFLabel("");
    setFNote("");
    setFExpiry("");
    setFLimitMode("unlimited");
    setFMax("");
    setFPerUser("");
    setFPaused(false);
    setFieldErrors({});
    setFormError(null);
  }

  function startEdit(c: DiscountCode) {
    const kind = kindOf(c);
    setEditingId(c.id);
    setFCode(c.code);
    setFKind(kind);
    setFPercent(kind === "PERCENT" ? String(c.percentOff) : "25");
    setFAmount(
      c.amountOffCents != null ? (c.amountOffCents / 100).toFixed(2) : ""
    );
    setFLabel(c.label ?? "");
    setFNote(c.note ?? "");
    setFExpiry(c.expiresAt ? toDateInputValue(c.expiresAt) : "");
    setFLimitMode(
      c.maxRedemptions == null
        ? "unlimited"
        : c.maxRedemptions === 1
          ? "once"
          : "count"
    );
    setFMax(
      c.maxRedemptions != null && c.maxRedemptions !== 1
        ? String(c.maxRedemptions)
        : ""
    );
    setFPerUser(c.maxPerUser != null ? String(c.maxPerUser) : "");
    setFPaused(!c.active);
    setFieldErrors({});
    setFormError(null);
    setNotice(null);
    formRef.current?.scrollIntoView({ block: "nearest" });
  }

  // Mirrors the server's zod bounds so nothing round-trips just to fail.
  function validate(): boolean {
    const errs: Partial<Record<FieldKey, string>> = {};
    const code = fCode.trim();
    if (code.length < 2) errs.code = "At least 2 characters.";
    else if (code.length > 40) errs.code = "40 characters max.";
    else if (/\s/.test(code)) errs.code = "No spaces — buyers type this in.";

    if (fKind === "PERCENT") {
      const pct = Number(fPercent);
      if (!Number.isInteger(pct) || pct < 1 || pct > 100) {
        errs.percent = "Whole number, 1–100.";
      }
    } else {
      const cents = dollarsToCents(fAmount);
      if (cents === null || cents < 1) errs.amount = "At least $0.01.";
      else if (cents > MAX_FIXED_CENTS) {
        errs.amount = `${fmtUsd(MAX_FIXED_CENTS)} max.`;
      }
    }

    if (fLimitMode === "count") {
      const n = Number(fMax);
      if (!Number.isInteger(n) || n < 1 || n > MAX_REDEMPTIONS) {
        errs.max = `Whole number, 1–${MAX_REDEMPTIONS.toLocaleString()}.`;
      }
    }
    if (provisioned && fPerUser.trim()) {
      const n = Number(fPerUser);
      if (!Number.isInteger(n) || n < 1 || n > MAX_PER_USER) {
        errs.perUser = `Whole number, 1–${MAX_PER_USER.toLocaleString()}.`;
      }
    }
    if (fExpiry) {
      const iso = expiryToIso(fExpiry);
      if (!iso) errs.expiry = "Not a real date.";
      else if (new Date(iso).getTime() <= Date.now()) {
        errs.expiry = "Pick a future date, or clear it.";
      }
    }
    if (fNote.trim().length > NOTE_MAX) errs.note = `${NOTE_MAX} chars max.`;
    if (fLabel.trim().length > LABEL_MAX) {
      errs.label = `${LABEL_MAX} chars max.`;
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function save() {
    setFormError(null);
    setNotice(null);
    if (!validate()) return;

    const code = fCode.trim().toUpperCase();
    const editing = editingId
      ? (codes.find((c) => c.id === editingId) ?? null)
      : null;
    // Guard the edit→create slip: if the row vanished under us (deleted in
    // another tab), saving must not quietly mint a brand-new code.
    if (editingId && !editing) {
      setFormError("That code is gone — reload before saving.");
      return;
    }
    const payload: CodeWritePayload = {
      // Percent stays the wire default: on the upgraded schema a fixed code
      // carries percentOff 0, and on today's schema FIXED can't be selected.
      percentOff: fKind === "PERCENT" ? Number(fPercent) : 0,
      note: fNote.trim() || null,
      expiresAt: fExpiry ? expiryToIso(fExpiry) : null,
      maxRedemptions:
        fLimitMode === "unlimited"
          ? null
          : fLimitMode === "once"
            ? 1
            : Number(fMax),
      active: !fPaused,
    };
    if (provisioned) {
      payload.kind = fKind;
      payload.amountOffCents =
        fKind === "FIXED" ? dollarsToCents(fAmount) : null;
      payload.label = fLabel.trim() || null;
      payload.maxPerUser = fPerUser.trim() ? Number(fPerUser) : null;
    }
    // Renaming is only sent when it actually changed — see the notice below.
    if (!editing || code !== editing.code.toUpperCase()) payload.code = code;

    setSaving(true);
    try {
      const res = await fetch(
        editing
          ? `/api/admin/org-discount-codes/${editing.id}`
          : "/api/admin/org-discount-codes",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409) {
          setFieldErrors({
            code: "Already taken — matching is case-insensitive.",
          });
          return;
        }
        throw new Error(humanizeError(data.error, res.status));
      }
      // A build whose PATCH schema predates code renaming silently strips the
      // field, which would look like a saved rename. Say so instead.
      const saved: DiscountCode | undefined = data.code;
      if (
        editing &&
        payload.code &&
        saved &&
        saved.code.toUpperCase() !== payload.code
      ) {
        setNotice(
          `Saved — but this build kept the code as ${saved.code}. Renaming needs the upgraded API.`
        );
      }
      resetForm();
      load();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(c: DiscountCode) {
    const next = !c.active;
    setCodes((prev) =>
      prev.map((x) => (x.id === c.id ? { ...x, active: next } : x))
    );
    setBusyId(c.id);
    const res = await fetch(`/api/admin/org-discount-codes/${c.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active: next }),
    });
    setBusyId(null);
    if (!res.ok) {
      setCodes((prev) =>
        prev.map((x) => (x.id === c.id ? { ...x, active: c.active } : x))
      );
      setListError("Couldn't change that code's status.");
    }
  }

  async function remove(c: DiscountCode) {
    if (
      !confirm(
        `Delete ${c.code}? Its redemption history goes with it — pause it instead to keep the numbers.`
      )
    ) {
      return;
    }
    const before = codes;
    setCodes((prev) => prev.filter((x) => x.id !== c.id));
    if (editingId === c.id) resetForm();
    const res = await fetch(`/api/admin/org-discount-codes/${c.id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      setCodes(before);
      setListError("Delete failed — the code is untouched.");
    }
  }

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return codes.filter((c) => {
      if (statusFilter === "live" && !c.active) return false;
      if (statusFilter === "paused" && c.active) return false;
      if (kindFilter !== "all" && kindOf(c) !== kindFilter) return false;
      if (!needle) return true;
      return [c.code, c.label ?? "", c.note ?? ""].some((s) =>
        s.toLowerCase().includes(needle)
      );
    });
  }, [codes, q, statusFilter, kindFilter]);

  // Prefer the endpoint's roll-up; otherwise sum the real per-code rows.
  const rollup = provisioned ? (totals ?? deriveTotals(stats)) : null;
  // Titled from the stored row, not the input, so a rename in progress
  // doesn't rewrite the heading mid-keystroke.
  const editingRow = editingId
    ? codes.find((c) => c.id === editingId)
    : undefined;

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300">
          Org discount codes
        </h2>
        <span className="text-[11px] text-ink-400">
          Applied at org checkout. One code per checkout.
        </span>
      </div>

      {!provisioned && (
        <div className="rounded-2xl border border-yellow-500/40 bg-yellow-500/5 px-3 py-2.5 mb-3 flex items-start gap-2">
          <AlertTriangle
            size={13}
            className="text-yellow-300 mt-0.5 shrink-0"
          />
          <div className="text-[11.5px] leading-snug">
            <div className="text-yellow-200 font-bold">
              Discount schema upgrade pending founder approval
            </div>
            <p className="text-ink-300 mt-0.5">
              Fixed-dollar codes, internal labels, per-user caps and the
              redemption ledger behind the analytics all ship with that
              migration. Until it runs those controls stay disabled and every
              analytic reads “—” rather than guessing. Percentage codes
              create, edit, pause and delete normally.
            </p>
          </div>
        </div>
      )}

      {/* Roll-up analytics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
        <StatTile
          icon={<BarChart3 size={13} />}
          label="Redemptions"
          value={rollup ? rollup.redemptions.toLocaleString() : "—"}
          caption={
            rollup
              ? rollup.lastRedeemedAt
                ? `Last ${new Date(rollup.lastRedeemedAt).toLocaleDateString()}`
                : "None yet"
              : "Pending migration"
          }
        />
        <StatTile
          icon={<DollarSign size={13} />}
          label="Discount given"
          value={rollup ? fmtUsd(rollup.totalDiscountCents) : "—"}
          caption={rollup ? "Across all codes" : "Pending migration"}
          accent
        />
        <StatTile
          icon={<Percent size={13} />}
          label="Rail split"
          value={
            rollup
              ? `${rollup.byChannel.stripe} / ${rollup.byChannel.usdc}`
              : "—"
          }
          caption={rollup ? "Stripe / USDC" : "Pending migration"}
        />
      </div>

      {/* Create + in-place edit form */}
      <Card className="p-4 mb-3">
        <div ref={formRef} className="flex items-center justify-between mb-3">
          <h3 className="text-[11px] font-bold uppercase tracking-widest text-ink-300">
            {editingId ? `Editing ${editingRow?.code ?? "code"}` : "New code"}
          </h3>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="h-7 px-2.5 rounded-full border border-ink-600 text-ink-300 hover:text-white text-[11px] font-bold inline-flex items-center gap-1"
            >
              <X size={11} /> Cancel edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {/* Code */}
          <div>
            <label className={LABEL_CLS}>Code</label>
            <input
              value={fCode}
              onChange={(e) => setFCode(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
              placeholder="LAUNCH50"
              className={cn(
                INPUT,
                "font-mono uppercase",
                fieldErrors.code && INPUT_BAD
              )}
            />
            <FieldError msg={fieldErrors.code} />
          </div>

          {/* Kind */}
          <div>
            <label className={LABEL_CLS}>Discount type</label>
            <div className="flex gap-1.5">
              <Pill
                active={fKind === "PERCENT"}
                onClick={() => setFKind("PERCENT")}
              >
                <Percent size={11} /> % off
              </Pill>
              <Pill
                active={fKind === "FIXED"}
                disabled={!provisioned}
                title={!provisioned ? PENDING_HINT : undefined}
                onClick={() => setFKind("FIXED")}
              >
                <DollarSign size={11} /> $ off
              </Pill>
            </div>
          </div>

          {/* Value */}
          <div>
            <label className={LABEL_CLS}>
              {fKind === "PERCENT" ? "Percent off" : "Amount off (USD)"}
            </label>
            {fKind === "PERCENT" ? (
              <input
                type="number"
                min={1}
                max={100}
                step={1}
                value={fPercent}
                onChange={(e) => setFPercent(e.target.value)}
                placeholder="25"
                className={cn(INPUT, fieldErrors.percent && INPUT_BAD)}
              />
            ) : (
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 text-sm">
                  $
                </span>
                <input
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={fAmount}
                  onChange={(e) => setFAmount(e.target.value)}
                  placeholder="5.00"
                  className={cn(
                    INPUT,
                    "pl-7",
                    fieldErrors.amount && INPUT_BAD
                  )}
                />
              </div>
            )}
            <FieldError msg={fieldErrors.percent ?? fieldErrors.amount} />
          </div>

          {/* Expiry */}
          <div>
            <label className={LABEL_CLS}>Expires (optional)</label>
            <input
              type="date"
              value={fExpiry}
              onChange={(e) => setFExpiry(e.target.value)}
              className={cn(INPUT, fieldErrors.expiry && INPUT_BAD)}
            />
            <FieldError msg={fieldErrors.expiry} />
          </div>

          {/* Internal label */}
          <div>
            <label className={LABEL_CLS}>
              Internal label{" "}
              {!provisioned && (
                <span className="text-yellow-300/70 normal-case tracking-normal font-semibold">
                  · pending
                </span>
              )}
            </label>
            <input
              value={fLabel}
              onChange={(e) => setFLabel(e.target.value)}
              disabled={!provisioned}
              title={!provisioned ? PENDING_HINT : undefined}
              placeholder="Podcast tour"
              className={cn(INPUT, fieldErrors.label && INPUT_BAD)}
            />
            <FieldError msg={fieldErrors.label} />
          </div>

          {/* Per-user cap */}
          <div>
            <label className={LABEL_CLS}>
              Per-user limit{" "}
              {!provisioned && (
                <span className="text-yellow-300/70 normal-case tracking-normal font-semibold">
                  · pending
                </span>
              )}
            </label>
            <input
              type="number"
              min={1}
              step={1}
              value={fPerUser}
              onChange={(e) => setFPerUser(e.target.value)}
              disabled={!provisioned}
              title={!provisioned ? PENDING_HINT : undefined}
              placeholder="Unlimited"
              className={cn(INPUT, fieldErrors.perUser && INPUT_BAD)}
            />
            <FieldError msg={fieldErrors.perUser} />
          </div>
        </div>

        {/* Usage limit */}
        <div className="mt-2.5">
          <label className={LABEL_CLS}>Total usage limit</label>
          <div className="flex flex-wrap items-center gap-1.5">
            <Pill
              active={fLimitMode === "unlimited"}
              onClick={() => setFLimitMode("unlimited")}
            >
              Unlimited
            </Pill>
            <Pill
              active={fLimitMode === "once"}
              onClick={() => setFLimitMode("once")}
            >
              One-time
            </Pill>
            <Pill
              active={fLimitMode === "count"}
              onClick={() => setFLimitMode("count")}
            >
              N uses
            </Pill>
            {fLimitMode === "count" && (
              <input
                type="number"
                min={1}
                step={1}
                value={fMax}
                onChange={(e) => setFMax(e.target.value)}
                placeholder="50"
                className={cn(
                  INPUT,
                  "w-24",
                  fieldErrors.max && INPUT_BAD
                )}
              />
            )}
          </div>
          <FieldError msg={fieldErrors.max} />
        </div>

        {/* Note */}
        <div className="mt-2.5">
          <div className="flex items-baseline justify-between">
            <label className={LABEL_CLS}>Note (optional)</label>
            <span className="text-[10px] text-ink-500 tabular-nums">
              {fNote.length}/{NOTE_MAX}
            </span>
          </div>
          <input
            value={fNote}
            onChange={(e) => setFNote(e.target.value)}
            placeholder="Launch week promo — shared in the founder AMA"
            className={cn(INPUT, fieldErrors.note && INPUT_BAD)}
          />
          <FieldError msg={fieldErrors.note} />
        </div>

        <div className="mt-3 grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-center">
          <label className="flex items-center gap-2.5 px-3 py-2 rounded-2xl border border-ink-600 cursor-pointer">
            <input
              type="checkbox"
              checked={fPaused}
              onChange={(e) => setFPaused(e.target.checked)}
              className="h-4 w-4 accent-white"
            />
            <span className="text-[12px]">
              <span className="text-white font-semibold">
                {editingId ? "Paused" : "Create paused"}
              </span>
              <span className="text-ink-400">
                {" "}
                — checkout rejects it until you resume.
              </span>
            </span>
          </label>
          <button
            type="button"
            onClick={save}
            disabled={saving || !fCode.trim()}
            className="h-10 px-4 rounded-full bg-white text-black text-xs font-bold hover:bg-ink-200 transition disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
          >
            {saving ? (
              <Loader2 size={14} className="animate-spin" />
            ) : editingId ? (
              <Pencil size={14} />
            ) : (
              <Plus size={14} />
            )}
            {editingId ? "Save changes" : "Create code"}
          </button>
        </div>

        {formError && <p className="text-red-400 text-sm mt-2">{formError}</p>}
      </Card>

      {notice && (
        <div className="rounded-2xl border border-yellow-500/40 bg-yellow-500/10 text-yellow-200 text-[12px] px-3 py-2 mb-3">
          {notice}
        </div>
      )}
      {listError && (
        <div className="rounded-2xl border border-red-500/40 bg-red-500/10 text-red-300 text-sm px-3 py-2 mb-3">
          {listError}
        </div>
      )}

      {/* Search + filters */}
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="relative flex-1">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
          />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search code, label, or note"
            className={cn(INPUT, "pl-9")}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(["all", "live", "paused"] as StatusFilter[]).map((s) => (
            <Pill
              key={s}
              compact
              active={statusFilter === s}
              onClick={() => setStatusFilter(s)}
            >
              {s}
            </Pill>
          ))}
          <span className="w-px h-5 bg-ink-700 mx-0.5" />
          {(["all", "PERCENT", "FIXED"] as KindFilter[]).map((k) => (
            <Pill
              key={k}
              compact
              active={kindFilter === k}
              disabled={!provisioned && k !== "all"}
              title={!provisioned && k !== "all" ? PENDING_HINT : undefined}
              onClick={() => setKindFilter(k)}
            >
              {k === "all" ? "any" : k === "PERCENT" ? "%" : "$"}
            </Pill>
          ))}
        </div>
      </div>

      {loading ? (
        <Card className="p-6 text-sm text-ink-400 text-center">Loading…</Card>
      ) : codes.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 text-center">
          No discount codes yet. Create one above.
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 text-center">
          No codes match this search or filter.
        </Card>
      ) : (
        <div className="rounded-2xl border border-ink-600 overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-ink-800/60 text-[10px] uppercase tracking-widest text-ink-400 font-bold">
              <tr>
                <th className="text-left px-3 py-2">Code</th>
                <th className="text-right px-3 py-2 w-20">Off</th>
                <th
                  className="text-right px-3 py-2 w-28"
                  title="Counted when a code is claimed at checkout start — abandoned carts included."
                >
                  Used
                </th>
                <th className="text-left px-3 py-2 hidden sm:table-cell">
                  Expires
                </th>
                <th className="text-left px-3 py-2 hidden md:table-cell">
                  Note
                </th>
                <th className="text-center px-3 py-2 w-16">Live</th>
                <th className="px-3 py-2 w-28" />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-700">
              {filtered.map((c) => (
                <Fragment key={c.id}>
                  <tr
                    className={cn(
                      "hover:bg-ink-800/40",
                      editingId === c.id && "bg-yellow-500/5",
                      !c.active && "opacity-60"
                    )}
                  >
                    <td className="px-3 py-2">
                      <div className="font-mono font-bold">{c.code}</div>
                      {c.label && (
                        <div className="text-[11px] text-ink-400 truncate max-w-[18ch]">
                          {c.label}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {valueOf(c)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {c.redemptionCount}
                      {c.maxRedemptions !== null
                        ? ` / ${c.maxRedemptions}`
                        : ""}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-ink-300 hidden sm:table-cell">
                      {c.expiresAt
                        ? new Date(c.expiresAt).toLocaleDateString()
                        : "—"}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-ink-400 truncate max-w-[20ch] hidden md:table-cell">
                      {c.note ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => toggleActive(c)}
                        disabled={busyId === c.id}
                        title={c.active ? "Pause" : "Resume"}
                        className="h-7 w-7 rounded-full hover:bg-ink-700 inline-flex items-center justify-center text-ink-300 disabled:opacity-50"
                      >
                        {busyId === c.id ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : c.active ? (
                          <Eye size={13} className="text-green-400" />
                        ) : (
                          <EyeOff size={13} />
                        )}
                      </button>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedId(expandedId === c.id ? null : c.id)
                          }
                          title="Details and analytics"
                          aria-expanded={expandedId === c.id}
                          className="h-7 w-7 rounded-full hover:bg-ink-700 inline-flex items-center justify-center text-ink-300"
                        >
                          <ChevronDown
                            size={13}
                            className={cn(
                              "transition-transform",
                              expandedId === c.id && "rotate-180"
                            )}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(c)}
                          title="Edit"
                          className="h-7 w-7 rounded-full hover:bg-ink-700 inline-flex items-center justify-center text-ink-200"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(c)}
                          title="Delete"
                          className="h-7 w-7 rounded-full hover:bg-red-500/15 inline-flex items-center justify-center text-red-400"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                  {expandedId === c.id && (
                    <tr className="bg-ink-900/40">
                      <td colSpan={7} className="px-3 py-3">
                        <CodeDetail
                          code={c}
                          stats={stats[c.id]}
                          provisioned={provisioned}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Per-code drawer: the fields the table hides, plus redemption analytics. */
function CodeDetail({
  code,
  stats,
  provisioned,
}: {
  code: DiscountCode;
  stats: DiscountStats | undefined;
  provisioned: boolean;
}) {
  const rows: [string, string][] = [
    ["Label", code.label ?? "—"],
    [
      "Per-user limit",
      code.maxPerUser != null ? code.maxPerUser.toLocaleString() : "Unlimited",
    ],
    [
      "Total limit",
      code.maxRedemptions != null
        ? code.maxRedemptions.toLocaleString()
        : "Unlimited",
    ],
    [
      "Created",
      `${new Date(code.createdAt).toLocaleDateString()} · @${code.createdBy.username}`,
    ],
  ];
  const analytics: [string, string][] = [
    ["Redemptions", provisioned && stats ? stats.redemptions.toLocaleString() : "—"],
    [
      "Discount given",
      provisioned && stats ? fmtUsd(stats.totalDiscountCents) : "—",
    ],
    [
      "Last redeemed",
      provisioned && stats?.lastRedeemedAt
        ? new Date(stats.lastRedeemedAt).toLocaleString()
        : provisioned
          ? "Never"
          : "—",
    ],
    [
      "Stripe / USDC",
      provisioned && stats
        ? `${stats.byChannel.stripe} / ${stats.byChannel.usdc}`
        : "—",
    ],
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2">
        {rows.map(([k, v]) => (
          <div key={k}>
            <div className="text-[10px] uppercase tracking-widest text-ink-500 font-bold">
              {k}
            </div>
            <div className="text-[12px] text-ink-200 truncate">{v}</div>
          </div>
        ))}
      </div>
      {code.note && (
        <p className="text-[12px] text-ink-300 leading-snug">{code.note}</p>
      )}
      <div className="rounded-xl border border-ink-700 bg-ink-800/40 px-3 py-2.5">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-2">
          {analytics.map(([k, v]) => (
            <div key={k}>
              <div className="text-[10px] uppercase tracking-widest text-ink-500 font-bold">
                {k}
              </div>
              <div className="text-[12px] text-white tabular-nums truncate">
                {v}
              </div>
            </div>
          ))}
        </div>
        <p className="text-[10.5px] text-ink-500 mt-2 leading-snug">
          {provisioned
            ? "Redemptions here come from the ledger. The “Used” counter in the table increments when a code is claimed at checkout start, so it also counts abandoned carts."
            : "Redemption analytics arrive with the pending schema upgrade. The “Used” counter in the table is the live claim counter — it increments at checkout start, abandoned carts included."}
        </p>
      </div>
    </div>
  );
}

function StatTile({
  icon,
  label,
  value,
  caption,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  caption: string;
  accent?: boolean;
}) {
  return (
    <Card
      className={cn(
        "p-3",
        accent && "border-green-500/40 bg-green-500/5"
      )}
    >
      <div className="text-ink-400 flex items-center gap-1.5 text-[11px] uppercase font-bold tracking-wide mb-1">
        {icon} {label}
      </div>
      <div
        className={cn(
          "text-xl font-bold tabular-nums",
          accent && "text-green-300"
        )}
      >
        {value}
      </div>
      <div className="text-[11px] text-ink-400">{caption}</div>
    </Card>
  );
}

function Pill({
  active,
  disabled,
  compact,
  title,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  compact?: boolean;
  title?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        "rounded-full border font-bold uppercase tracking-widest transition inline-flex items-center justify-center gap-1.5",
        compact ? "h-8 px-2.5 text-[10px]" : "h-10 px-3 text-[11px]",
        active
          ? "border-white bg-white text-black"
          : "border-ink-600 text-ink-300 hover:text-white hover:border-ink-500",
        disabled && "opacity-40 cursor-not-allowed hover:text-ink-300 hover:border-ink-600"
      )}
    >
      {children}
    </button>
  );
}

function FieldError({ msg }: { msg?: string }) {
  if (!msg) return null;
  return <p className="text-[11px] text-red-400 mt-1 px-3">{msg}</p>;
}

interface CodeWritePayload {
  code?: string;
  percentOff?: number;
  kind?: DiscountKindKey;
  amountOffCents?: number | null;
  label?: string | null;
  note?: string | null;
  expiresAt?: string | null;
  maxRedemptions?: number | null;
  maxPerUser?: number | null;
  active?: boolean;
}

/** Fixed vs percent, inferred when the `kind` column isn't there yet. */
function kindOf(c: DiscountCode): DiscountKindKey {
  return c.kind ?? (c.amountOffCents != null ? "FIXED" : "PERCENT");
}

function valueOf(c: DiscountCode): string {
  return kindOf(c) === "FIXED" && c.amountOffCents != null
    ? fmtUsd(c.amountOffCents)
    : `${c.percentOff}%`;
}

function fmtUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function dollarsToCents(raw: string): number | null {
  const n = Number(raw.replace(/[$,\s]/g, ""));
  if (!raw.trim() || !Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

// Date-only input read in local time, matching the convention the checkout
// endpoints already store. Kept identical to avoid a second, drifting rule.
function expiryToIso(dateStr: string): string | null {
  const d = new Date(`${dateStr}T23:59:59`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function toDateInputValue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** Tolerant reader — the analytics payload is shaped by the API, not by us. */
function readStats(raw: unknown): DiscountStats | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const ch = (s.byChannel ?? {}) as Record<string, unknown>;
  return {
    redemptions: num(s.redemptions),
    totalDiscountCents: num(s.totalDiscountCents),
    lastRedeemedAt:
      typeof s.lastRedeemedAt === "string" ? s.lastRedeemedAt : null,
    byChannel: { stripe: num(ch.stripe), usdc: num(ch.usdc) },
  };
}

/** Accepts either a map keyed by code id or an array of rows carrying one. */
function normalizeStats(
  raw: unknown
): Record<string, DiscountStats> | null {
  if (!raw || typeof raw !== "object") return null;
  const entries: [string, unknown][] = Array.isArray(raw)
    ? raw.map((row) => {
        const r = (row ?? {}) as Record<string, unknown>;
        return [String(r.codeId ?? r.id ?? ""), row];
      })
    : Object.entries(raw as Record<string, unknown>);
  const out: Record<string, DiscountStats> = {};
  for (const [id, value] of entries) {
    const parsed = readStats(value);
    if (id && parsed) out[id] = parsed;
  }
  return out;
}

// Zeros when there is nothing to sum — a provisioned ledger with no
// redemptions yet reads "0", which is a fact, not a guess.
function deriveTotals(stats: Record<string, DiscountStats>): DiscountStats {
  return Object.values(stats).reduce<DiscountStats>(
    (acc, s) => ({
      redemptions: acc.redemptions + s.redemptions,
      totalDiscountCents: acc.totalDiscountCents + s.totalDiscountCents,
      lastRedeemedAt:
        s.lastRedeemedAt &&
        (!acc.lastRedeemedAt || s.lastRedeemedAt > acc.lastRedeemedAt)
          ? s.lastRedeemedAt
          : acc.lastRedeemedAt,
      byChannel: {
        stripe: acc.byChannel.stripe + s.byChannel.stripe,
        usdc: acc.byChannel.usdc + s.byChannel.usdc,
      },
    }),
    {
      redemptions: 0,
      totalDiscountCents: 0,
      lastRedeemedAt: null,
      byChannel: { stripe: 0, usdc: 0 },
    }
  );
}

function humanizeError(code: string | undefined, status?: number): string {
  switch (code) {
    case "CODE_ALREADY_EXISTS":
      return "That code already exists — matching is case-insensitive.";
    case "NOT_PROVISIONED":
      return "That needs the pending discount schema upgrade.";
    case "INVALID_BODY":
      return "The server rejected those values.";
    case "FORBIDDEN":
      return "Admin only.";
    case "NOT_FOUND":
      return "That code no longer exists.";
    default:
      return code ?? (status ? `Request failed (${status}).` : "Action failed.");
  }
}

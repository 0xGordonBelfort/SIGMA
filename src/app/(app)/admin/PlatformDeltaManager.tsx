"use client";

// Founder-only manager for the two PLATFORM Δ marks — the Δ badges the
// founder hands out directly, with NO Organization row and NO payment
// anywhere in the path. Slot PLATFORM_SIGMA is Sigma's own Δ (it renders
// the green Σ mark); slot SECOND_COMPANY is the partner company's Δ, with
// its own uploaded graphic, its own label, and its own separate handle
// list. The two slots are deliberately independent — a handle on one list
// gets nothing from the other.
//
// PROVISIONING: the tables behind this arrive with a migration that is
// still awaiting founder approval. GET reports `provisioned`, and while
// it is false every control here is disabled and the banner says so out
// loud — a grant that cannot be written must never look like it worked.
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ImagePlus,
  Loader2,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Card } from "@/components/ui/Card";
import { SigmaBadge } from "@/components/ui/SigmaBadge";

// Mirrors the PlatformDelta* view-models in src/lib/platformDelta.ts.
// Declared locally — the same convention OrgWhitelistManager uses — so
// this client component never reaches into a prisma-backed module.
type SlotKey = "PLATFORM_SIGMA" | "SECOND_COMPANY";

interface BadgeVM {
  id: string;
  slot: SlotKey;
  label: string;
  badgeUrl: string | null;
  grantCount: number;
}

interface GrantVM {
  id: string;
  badgeId: string;
  slot: SlotKey;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  createdAt: string;
}

interface DeltaState {
  provisioned: boolean;
  badges: BadgeVM[];
  grants: GrantVM[];
}

/** One typeahead hit — the subset of /api/admin/users/search we render. */
interface UserHit {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

// The API speaks in codes; the founder should read sentences.
const ERROR_COPY: Record<string, string> = {
  USER_NOT_FOUND: "No Sigma account with that handle.",
  ALREADY_GRANTED: "That handle already holds this Δ.",
  NOT_PROVISIONED:
    "The Δ tables aren't provisioned yet — nothing was saved.",
  FORBIDDEN: "Founder access required.",
  INVALID_BODY: "Check the handle and try again.",
};

function errorCopy(code: unknown, status: number): string {
  if (typeof code === "string" && ERROR_COPY[code]) return ERROR_COPY[code];
  if (typeof code === "string" && code) return code;
  return `Request failed (${status}).`;
}

// Matches the server-side cap in /api/upload/org-badge so an oversized
// file is refused before it goes over the wire.
const MAX_BADGE_BYTES = 2 * 1024 * 1024;

export function PlatformDeltaManager() {
  const [state, setState] = useState<DeltaState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Per-slot grant state — kept separate so an error on one Δ never
  // blanks the other one's form.
  const [granting, setGranting] = useState<SlotKey | null>(null);
  const [sigmaError, setSigmaError] = useState<string | null>(null);
  const [secondError, setSecondError] = useState<string | null>(null);

  // Second-company badge form.
  const [secondLabel, setSecondLabel] = useState("");
  const [secondBadgeUrl, setSecondBadgeUrl] = useState<string | null>(null);
  const [secondDirty, setSecondDirty] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [savingBadge, setSavingBadge] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function load() {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/admin/platform-delta", {
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(errorCopy(data.error, res.status));
      const next: DeltaState = {
        provisioned: !!data.provisioned,
        badges: data.badges ?? [],
        grants: data.grants ?? [],
      };
      setState(next);
      // Seed the second-company form from whatever is stored so the
      // founder edits live values, not blanks. Only done on a full load
      // (mount / retry) — grants mutate state in place precisely so a
      // refetch can never clobber an in-progress label edit.
      const second = next.badges.find((b) => b.slot === "SECOND_COMPANY");
      setSecondLabel(second?.label ?? "");
      setSecondBadgeUrl(second?.badgeUrl ?? null);
      setSecondDirty(false);
    } catch (e) {
      setState(null);
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);

  const provisioned = !!state?.provisioned;
  const sigmaBadge =
    state?.badges.find((b) => b.slot === "PLATFORM_SIGMA") ?? null;
  const secondBadge =
    state?.badges.find((b) => b.slot === "SECOND_COMPANY") ?? null;
  // Counts come off the grants array, never badge.grantCount — one source
  // of truth keeps the header count and the list below it in step after an
  // optimistic add or revoke.
  const sigmaGrants =
    state?.grants.filter((g) => g.slot === "PLATFORM_SIGMA") ?? [];
  const secondGrants =
    state?.grants.filter((g) => g.slot === "SECOND_COMPANY") ?? [];
  // Stored label first, then the in-progress draft, so the copy names the
  // partner as soon as the founder types it.
  const secondName =
    secondBadge?.label || secondLabel.trim() || "Second company";

  /** Returns true when the grant landed, so the field can clear itself. */
  async function grant(slot: SlotKey, username: string): Promise<boolean> {
    const setError =
      slot === "PLATFORM_SIGMA" ? setSigmaError : setSecondError;
    setError(null);
    setGranting(slot);
    try {
      const res = await fetch("/api/admin/platform-delta", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slot, username }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(errorCopy(data.error, res.status));
      const row = data.grant as GrantVM | undefined;
      if (!row) throw new Error("Grant failed — the server returned no row.");
      setState((prev) =>
        prev ? { ...prev, grants: [row, ...prev.grants] } : prev
      );
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setGranting(null);
    }
  }

  async function revoke(g: GrantVM) {
    const which =
      g.slot === "PLATFORM_SIGMA" ? "Sigma Δ" : `${secondName} Δ`;
    if (!confirm(`Remove the ${which} from @${g.username}?`)) return;
    const before = state;
    setState((prev) =>
      prev ? { ...prev, grants: prev.grants.filter((x) => x.id !== g.id) } : prev
    );
    const res = await fetch(`/api/admin/platform-delta/${g.id}`, {
      method: "DELETE",
    });
    if (!res.ok && before) setState(before);
  }

  async function uploadBadgeImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Clearing the input lets the founder re-pick the same file after a
    // failed upload — otherwise onChange never fires again.
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    setSecondError(null);
    if (!file.type.startsWith("image/")) {
      return setSecondError("Pick an image file.");
    }
    if (file.size > MAX_BADGE_BYTES) {
      return setSecondError("Badge image must be 2 MB or smaller.");
    }
    setUploading(true);
    try {
      // Reuses the existing org-badge endpoint — a Δ graphic is the same
      // kind of asset, so there is no second upload path to maintain.
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/org-badge", {
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(errorCopy(data.error, res.status));
      setSecondBadgeUrl(data.publicUrl ?? null);
      // Uploaded, not yet recorded — Save writes it to the badge row.
      setSecondDirty(true);
    } catch (err) {
      setSecondError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function saveSecondBadge() {
    const label = secondLabel.trim();
    if (!label) return setSecondError("Give the badge a label.");
    setSecondError(null);
    setSavingBadge(true);
    try {
      const res = await fetch("/api/admin/platform-delta/badge", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slot: "SECOND_COMPANY",
          label,
          badgeUrl: secondBadgeUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(errorCopy(data.error, res.status));
      const badge = data.badge as BadgeVM | undefined;
      if (badge) {
        setState((prev) =>
          prev
            ? {
                ...prev,
                badges: [
                  ...prev.badges.filter((b) => b.slot !== badge.slot),
                  badge,
                ],
              }
            : prev
        );
      }
      setSecondDirty(false);
    } catch (e) {
      setSecondError((e as Error).message);
    } finally {
      setSavingBadge(false);
    }
  }

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300">
          Platform Δ badges
        </h2>
        <span className="text-[11px] text-ink-400 text-right">
          Two independent lists. Granted by hand, never sold.
        </span>
      </div>

      {/* Honest provisioning banner — the tables genuinely do not exist
          yet, so say it plainly instead of failing on submit. */}
      {state && !provisioned && (
        <div
          role="status"
          className="rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] px-4 py-3 mb-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              size={14}
              className="text-amber-300 shrink-0 mt-0.5"
            />
            <p className="text-[12px] leading-snug text-amber-100/90">
              <span className="font-bold">
                The Δ tables aren&apos;t provisioned yet.
              </span>{" "}
              The migration that creates them is pending founder approval,
              so assignment is disabled and nothing typed here can be
              stored. Every field below stays locked until it lands.
            </p>
          </div>
        </div>
      )}

      {loadError && (
        <Card className="p-4 mb-3">
          <p className="text-red-400 text-sm">{loadError}</p>
          <button
            type="button"
            onClick={load}
            className="mt-2 h-9 px-4 rounded-full bg-white text-black text-xs font-bold hover:bg-ink-200 transition"
          >
            Retry
          </button>
        </Card>
      )}

      {loading ? (
        <Card className="p-6 text-sm text-ink-400 text-center">Loading…</Card>
      ) : (
        // Side by side on wide viewports, stacked below — the Tools drawer
        // is a single 640px column, so the two Δ programs sit next to each
        // other inside this one section rather than as two drawer rows.
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* ── Section A · Sigma's own Δ ───────────────────────────── */}
          <SlotPanel
            title="Platform Sigma Δ"
            count={sigmaGrants.length}
            preview={<SigmaBadge size={22} title="Sigma Δ" />}
            blurb="Sigma's own Δ. No payment, no organization required — the founder grants it by handle and the green Σ mark appears on their name."
          >
            <GrantHandleField
              disabled={!provisioned}
              busy={granting === "PLATFORM_SIGMA"}
              onGrant={(handle) => grant("PLATFORM_SIGMA", handle)}
            />
            {sigmaError && (
              <p className="text-red-400 text-sm mt-2">{sigmaError}</p>
            )}
            <GrantList
              grants={sigmaGrants}
              disabled={!provisioned}
              empty={
                provisioned
                  ? "No handles hold the Sigma Δ yet."
                  : "Assignment unlocks once the migration lands."
              }
              onRevoke={revoke}
            />
            {sigmaBadge && (
              <p className="text-[11px] text-ink-400 mt-2">
                Label: {sigmaBadge.label}
              </p>
            )}
          </SlotPanel>

          {/* ── Section B · the second company's Δ ──────────────────── */}
          <SlotPanel
            title="Second-company Δ"
            count={secondGrants.length}
            preview={
              secondBadgeUrl ? (
                <span
                  className="inline-flex items-center justify-center bg-ink-800 overflow-hidden ring-1 ring-white/10 shrink-0 rounded-[5px]"
                  style={{ width: 22, height: 22 }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={secondBadgeUrl}
                    alt={`${secondName} badge`}
                    className="w-full h-full object-cover"
                  />
                </span>
              ) : (
                <SigmaBadge size={22} title={`${secondName} Δ`} />
              )
            }
            blurb="A partner company's Δ, with its own graphic and its own separate handle list. Also free — no payment, no organization required."
          >
            {/* Badge graphic + label */}
            <div className="flex items-start gap-3">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={!provisioned || uploading}
                title="Upload badge graphic"
                className="relative h-16 w-16 shrink-0 rounded-2xl bg-ink-800 border border-ink-600 hover:border-white transition flex items-center justify-center overflow-hidden disabled:opacity-50 disabled:hover:border-ink-600"
              >
                {uploading ? (
                  <Loader2 size={18} className="animate-spin text-ink-400" />
                ) : secondBadgeUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={secondBadgeUrl}
                    alt="second-company badge"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImagePlus size={18} className="text-ink-400" />
                )}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                onChange={uploadBadgeImage}
                className="hidden"
              />
              <div className="flex-1 min-w-0 space-y-2">
                <input
                  value={secondLabel}
                  onChange={(e) => {
                    setSecondLabel(e.target.value);
                    setSecondDirty(true);
                  }}
                  disabled={!provisioned}
                  placeholder="Company label (e.g. 'Acme')"
                  aria-label="Second-company badge label"
                  className="h-10 w-full rounded-full bg-ink-800 border border-ink-600 px-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white disabled:opacity-50"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={saveSecondBadge}
                    disabled={
                      !provisioned ||
                      savingBadge ||
                      uploading ||
                      !secondDirty ||
                      !secondLabel.trim()
                    }
                    className="h-9 px-4 rounded-full bg-white text-black text-xs font-bold hover:bg-ink-200 transition disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                  >
                    {savingBadge && (
                      <Loader2 size={13} className="animate-spin" />
                    )}
                    Save badge
                  </button>
                  <span className="text-[11px] text-ink-400 leading-snug">
                    {secondDirty
                      ? "Unsaved"
                      : secondBadgeUrl
                        ? "PNG/SVG ≤ 2 MB"
                        : "No graphic — falls back to the Σ mark"}
                  </span>
                </div>
              </div>
            </div>

            <div className="h-px bg-ink-700 my-3" />

            <GrantHandleField
              disabled={!provisioned}
              busy={granting === "SECOND_COMPANY"}
              onGrant={(handle) => grant("SECOND_COMPANY", handle)}
            />
            {secondError && (
              <p className="text-red-400 text-sm mt-2">{secondError}</p>
            )}
            <GrantList
              grants={secondGrants}
              disabled={!provisioned}
              empty={
                provisioned
                  ? `No handles hold the ${secondName} Δ yet.`
                  : "Assignment unlocks once the migration lands."
              }
              onRevoke={revoke}
            />
          </SlotPanel>
        </div>
      )}
    </div>
  );
}

/** Shared chrome for the two Δ programs so they read as one system. */
function SlotPanel({
  title,
  count,
  preview,
  blurb,
  children,
}: {
  title: string;
  count: number;
  preview: React.ReactNode;
  blurb: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 mb-1.5">
        {preview}
        <h3 className="flex-1 min-w-0 text-[13px] font-extrabold text-white truncate">
          {title}
        </h3>
        <span className="text-[11px] font-bold text-ink-400 tabular-nums shrink-0">
          {count}
        </span>
      </div>
      <p className="text-[11.5px] text-ink-400 leading-snug mb-3">{blurb}</p>
      {children}
    </Card>
  );
}

/**
 * Handle field with a debounced typeahead over the admin user search.
 * Owns its own query state so the two panels never share a draft.
 */
function GrantHandleField({
  disabled,
  busy,
  onGrant,
}: {
  disabled: boolean;
  busy: boolean;
  /** Resolves true when the grant landed — the field then clears itself. */
  onGrant: (handle: string) => Promise<boolean>;
}) {
  const [handle, setHandle] = useState("");
  const [hits, setHits] = useState<UserHit[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // The handle a hit was picked with. Compared by value rather than held
  // as a one-shot flag so the list stays closed for exactly that handle
  // and re-opens the moment the founder edits it again.
  const pickedRef = useRef<string | null>(null);

  useEffect(() => {
    const q = handle.replace(/^@/, "").trim();
    if (disabled || q.length < 2 || pickedRef.current === q) {
      setHits([]);
      setSearching(false);
      return;
    }
    // `stale` guards the async gap so a slow response for an older query
    // can't overwrite the newer one's hits.
    let stale = false;
    setSearching(true);
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/admin/users/search?q=${encodeURIComponent(q)}`,
          { cache: "no-store" }
        );
        const data = await res.json().catch(() => ({}));
        if (!stale) setHits(((data.users ?? []) as UserHit[]).slice(0, 5));
      } catch {
        if (!stale) setHits([]);
      } finally {
        if (!stale) setSearching(false);
      }
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(t);
    };
  }, [handle, disabled]);

  async function submit() {
    const h = handle.replace(/^@/, "").trim();
    if (!h || busy || disabled) return;
    const ok = await onGrant(h);
    if (ok) {
      setHandle("");
      setHits([]);
      inputRef.current?.focus();
    }
  }

  function pick(u: UserHit) {
    pickedRef.current = u.username;
    setHandle(u.username);
    setHits([]);
    inputRef.current?.focus();
  }

  return (
    <div>
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <div className="relative">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400">
            @
          </span>
          <input
            ref={inputRef}
            value={handle}
            onChange={(e) => setHandle(e.target.value.replace(/^@/, ""))}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            disabled={disabled}
            placeholder="username"
            aria-label="Handle to grant"
            className="h-10 w-full rounded-full bg-ink-800 border border-ink-600 pl-7 pr-8 text-white placeholder:text-ink-400 focus:outline-none focus:border-white disabled:opacity-50"
          />
          {searching ? (
            <Loader2
              size={13}
              className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-ink-400"
            />
          ) : (
            <Search
              size={13}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-500 pointer-events-none"
            />
          )}
        </div>
        <button
          type="button"
          onClick={submit}
          disabled={disabled || busy || !handle.trim()}
          className="h-10 px-4 rounded-full bg-white text-black text-xs font-bold hover:bg-ink-200 transition disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
        >
          {busy ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Plus size={14} />
          )}
          Grant
        </button>
      </div>

      {hits.length > 0 && (
        <div className="mt-2 rounded-2xl border border-ink-600 divide-y divide-ink-700 overflow-hidden">
          {hits.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => pick(u)}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-ink-800/60 transition"
            >
              <Avatar src={u.avatarUrl} alt={u.username} size={24} />
              <span className="flex-1 min-w-0 text-[12px] font-bold text-white truncate">
                @{u.username}
                {u.displayName && (
                  <span className="text-ink-400 font-normal">
                    {" "}
                    · {u.displayName}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Holder list for one Δ slot. */
function GrantList({
  grants,
  disabled,
  empty,
  onRevoke,
}: {
  grants: GrantVM[];
  disabled: boolean;
  empty: string;
  onRevoke: (g: GrantVM) => void;
}) {
  if (grants.length === 0) {
    return (
      <p className="text-[11.5px] text-ink-400 mt-3 px-1 leading-snug">
        {empty}
      </p>
    );
  }
  return (
    <div className="mt-3 rounded-2xl border border-ink-600 divide-y divide-ink-700">
      {grants.map((g) => (
        <div key={g.id} className="flex items-center gap-2.5 px-3 py-2.5">
          <Avatar
            src={g.avatarUrl}
            alt={g.username}
            size={28}
            className="!rounded-xl"
          />
          <div className="flex-1 min-w-0">
            <div className="text-[12.5px] font-bold text-white truncate">
              @{g.username}
              {g.displayName && (
                <span className="text-ink-400 font-normal">
                  {" "}
                  · {g.displayName}
                </span>
              )}
            </div>
            <div className="text-[11px] text-ink-400 truncate">
              Granted {new Date(g.createdAt).toLocaleDateString()}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onRevoke(g)}
            disabled={disabled}
            className="h-8 w-8 rounded-full text-ink-400 hover:bg-red-500/15 hover:text-red-400 inline-flex items-center justify-center transition shrink-0 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-ink-400"
            aria-label={`Remove Δ from @${g.username}`}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

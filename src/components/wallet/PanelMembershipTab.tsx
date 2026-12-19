"use client";

// PanelMembershipTab — the in-panel Membership view rendered inside the
// wallet popover (PortfolioPanel). Shows the viewer's badge standing
// from GET /api/me/subscriptions and offers the day-2 actions in place:
//
//   • MATRIX — badge, price, payment method, renews/paid-through date,
//     grace + cancel-pending states, "Renew now" (→ /renew, the Matrix
//     pay modal) when a manual USDC renewal needs attention, and a
//     two-step cancel against POST /api/subscriptions/[id]/cancel.
//   • GOLD (org owner) — org name + seat count + $99+$9×seats readout,
//     PAST_DUE/renewal-due states with "Renew now" (→ the org
//     dashboard, whose billing card is already in renew mode), plus
//     INLINE team management: the same add/remove-by-@handle the org
//     dashboard uses (same routes, same humanized errors, same
//     bills-at-next-renewal readout after an add).
//   • DELTA — which org's seat + badge the viewer carries.
//   • Empty — honest "no badge yet" + a Browse badges CTA (→ /renew,
//     which hosts the storefront modal when nothing org-side is due).
//
// Fetching is LAZY (PortfolioPanel gates the mount on visited.membership)
// and cached for the life of the panel, matching PanelReferralsTab.
// GRACE_PERIOD renders as a live badge with a yellow renew nudge —
// perk-rule: the badge survives the grace window.
//
// `demo` (dev previews only) freezes the tab on canned data — no fetch.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  BadgeCheck,
  Loader2,
  Trash2,
  TriangleAlert,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";
import { DeltaGlyph } from "@/components/org/BadgeIcon";

// ── /api/me/subscriptions shape (see the route's doc block) ─────────
export interface MembershipSummary {
  matrix: {
    id: string;
    status: "ACTIVE" | "GRACE_PERIOD";
    method: "STRIPE" | "SOLANA";
    currentPeriodEnd: string;
    priceUsd: number;
    cancelPending: boolean;
    renewalDue: boolean;
  } | null;
  goldOrg: {
    id: string;
    slug: string;
    name: string;
    badgeUrl: string | null;
    status: "ACTIVE" | "PAST_DUE";
    seats: number;
    monthlyUsd: number;
    method: "stripe" | "usdc";
    currentPeriodEnd: string | null;
    renewalDue: boolean;
  } | null;
  deltaSeat: { slug: string; name: string; badgeUrl: string | null } | null;
  diamondMultiplier: 1 | 2;
}

interface MemberLite {
  id: string;
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
}

export interface MembershipDemo {
  summary: MembershipSummary;
  /** Team list for the Gold section (skips the members fetch). */
  members?: MemberLite[];
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function humanizeMemberError(code: string | undefined): string {
  switch (code) {
    case "USER_NOT_FOUND":
      return "No user with that @handle.";
    case "ORG_NOT_ACTIVE":
      return "The org isn't active — renew before adding seats.";
    case "INVALID_BODY":
      return "Enter a valid @handle.";
    case "FORBIDDEN":
      return "Only the org owner can manage the team.";
    default:
      return code ?? "Something went wrong.";
  }
}

export function PanelMembershipTab({ demo }: { demo?: MembershipDemo }) {
  const [summary, setSummary] = useState<MembershipSummary | null>(
    demo?.summary ?? null
  );
  const [state, setState] = useState<"loading" | "ready" | "error">(
    demo ? "ready" : "loading"
  );

  const load = useCallback(() => {
    if (demo) return;
    setState("loading");
    fetch("/api/me/subscriptions")
      .then((r) =>
        r.ok ? r.json() : Promise.reject(new Error(String(r.status)))
      )
      .then((data: MembershipSummary) => {
        setSummary(data);
        setState("ready");
      })
      .catch(() => setState("error"));
  }, [demo]);

  useEffect(() => {
    load();
  }, [load]);

  if (state === "loading") {
    return (
      <div className="space-y-2">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="h-[92px] rounded-xl border border-ink-700/70 bg-ink-950 animate-pulse"
          />
        ))}
      </div>
    );
  }
  if (state === "error" || !summary) {
    return (
      <div className="rounded-xl border border-ink-700/70 bg-ink-950 p-4 text-center">
        <p className="text-[12px] text-ink-300">
          Couldn&apos;t load your membership.
        </p>
        <button
          type="button"
          onClick={load}
          className="mt-2 h-8 px-3 rounded-lg border border-ink-600 text-[12px] font-bold text-white hover:bg-white/[0.06] transition"
        >
          Retry
        </button>
      </div>
    );
  }

  const { matrix, goldOrg, deltaSeat } = summary;
  const empty = !matrix && !goldOrg && !deltaSeat;

  return (
    <div className="space-y-2.5">
      {empty && (
        <div className="rounded-xl border border-dashed border-ink-700 bg-ink-950 p-4 text-center">
          <BadgeCheck size={18} className="mx-auto mb-1.5 text-ink-500" />
          <p className="text-[12px] text-ink-300 leading-relaxed">
            No badge yet — Matrix, Gold and Team Delta live in the badge
            storefront.
          </p>
          <Link
            href="/renew"
            className="mt-2.5 inline-flex h-8 px-3 items-center rounded-lg bg-green-500 hover:bg-green-400 text-black text-[12px] font-extrabold transition"
          >
            Browse badges
          </Link>
        </div>
      )}

      {matrix && <MatrixCard matrix={matrix} demo={!!demo} />}
      {goldOrg && <GoldCard org={goldOrg} demoMembers={demo?.members} />}
      {deltaSeat && (
        <div className="rounded-xl border border-ink-700/70 bg-ink-950 p-3">
          <div className="flex items-center gap-2.5">
            <span
              style={{
                filter: "drop-shadow(0 0 5px rgba(252, 211, 77, 0.4))",
              }}
            >
              <DeltaGlyph size={20} title="Team Delta badge" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-bold text-white">
                Team Delta seat
              </div>
              <div className="text-[11px] text-ink-400 truncate">
                via {deltaSeat.name} — the org covers your seat.
              </div>
            </div>
            {deltaSeat.badgeUrl && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={deltaSeat.badgeUrl}
                alt={`${deltaSeat.name} badge`}
                className="h-6 w-6 rounded-md object-cover"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Matrix section ────────────────────────────────────────────────── */
function MatrixCard({
  matrix,
  demo,
}: {
  matrix: NonNullable<MembershipSummary["matrix"]>;
  demo: boolean;
}) {
  type CancelState = "idle" | "confirm" | "busy" | "done" | "error";
  const [cancel, setCancel] = useState<CancelState>("idle");
  // Whether the cancel we just fired deferred to period end, captured at click
  // time because the optimistic "done" copy renders before any refetch. Both
  // rails now honor a paid remainder, so this can no longer be read off
  // `method` — USDC defers too whenever the period has time left on it.
  const [cancelDeferred, setCancelDeferred] = useState(false);
  const grace = matrix.status === "GRACE_PERIOD";

  async function doCancel() {
    if (demo) return; // preview never mutates
    // Mirrors the server's rule (subscriptions/[id]/cancel): a row that is
    // ACTIVE with time left keeps its remainder; anything else terminates now.
    const deferred =
      matrix.status === "ACTIVE" &&
      new Date(matrix.currentPeriodEnd).getTime() > Date.now();
    setCancel("busy");
    try {
      const res = await fetch(`/api/subscriptions/${matrix.id}/cancel`, {
        method: "POST",
      });
      if (!res.ok) throw new Error();
      setCancelDeferred(deferred);
      setCancel("done");
    } catch {
      setCancel("error");
    }
  }

  return (
    <div
      className={cn(
        "rounded-xl border bg-ink-950 p-3",
        grace ? "border-yellow-500/40" : "border-ink-700/70"
      )}
    >
      <div className="flex items-center gap-2.5">
        <span
          className="text-green-400"
          style={{ filter: "drop-shadow(0 0 5px rgba(74, 222, 128, 0.5))" }}
        >
          <HollowCheckSeal size={20} strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold text-white">
            Matrix · ${matrix.priceUsd}/mo
          </div>
          <div className="text-[11px] text-ink-400">
            {matrix.method === "STRIPE" ? "Card" : "USDC"} ·{" "}
            {cancel === "done"
              ? cancelDeferred
                ? `cancels ${fmtDate(matrix.currentPeriodEnd)}`
                : "canceled"
              : matrix.cancelPending
                ? `cancels ${fmtDate(matrix.currentPeriodEnd)}`
                : grace
                  ? "grace period"
                  : matrix.method === "STRIPE"
                    ? `renews ${fmtDate(matrix.currentPeriodEnd)}`
                    : `paid through ${fmtDate(matrix.currentPeriodEnd)}`}
          </div>
        </div>
        <span
          className={cn(
            "shrink-0 px-1.5 py-0.5 rounded-full border text-[10px] font-bold",
            grace
              ? "border-yellow-500/50 text-yellow-300"
              : "border-green-400/50 text-green-300"
          )}
        >
          {grace ? "GRACE" : "ACTIVE"}
        </span>
      </div>

      {/* Grace / renewal-due nudge — badge is still live (perk rule),
          but the clock is running. */}
      {(grace || matrix.renewalDue) && cancel !== "done" && (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-2.5 py-1.5">
          <TriangleAlert size={12} className="shrink-0 text-yellow-400" />
          <span className="flex-1 text-[11px] text-yellow-200/90 leading-snug">
            {grace
              ? "Payment missed — your badge stays through the grace day."
              : "USDC doesn't auto-renew — your period ends within 24h."}
          </span>
          <Link
            href="/renew"
            className="shrink-0 h-7 px-2.5 inline-flex items-center rounded-lg bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold transition"
          >
            Renew now
          </Link>
        </div>
      )}

      {/* Cancel — two-step inline confirm; never a browser confirm(). */}
      <div className="mt-2">
        {cancel === "done" ? (
          <p className="text-[11px] text-ink-400">
            {cancelDeferred
              ? "Cancellation scheduled — the badge stays until the period ends."
              : "Subscription canceled."}
          </p>
        ) : cancel === "confirm" || cancel === "busy" ? (
          <div className="flex items-center gap-2">
            <span className="flex-1 text-[11px] text-ink-300">
              {matrix.method === "STRIPE"
                ? "Cancel at period end?"
                : "Cancel now? The badge ends immediately."}
            </span>
            <button
              type="button"
              onClick={() => setCancel("idle")}
              disabled={cancel === "busy"}
              className="h-7 px-2.5 rounded-lg border border-ink-600 text-[11px] font-bold text-white hover:bg-white/[0.06] transition disabled:opacity-40"
            >
              Keep it
            </button>
            <button
              type="button"
              onClick={() => void doCancel()}
              disabled={cancel === "busy"}
              className="h-7 px-2.5 rounded-lg bg-red-500/90 hover:bg-red-400 text-black text-[11px] font-extrabold inline-flex items-center gap-1 transition disabled:opacity-60"
            >
              {cancel === "busy" && (
                <Loader2 size={11} className="animate-spin" />
              )}
              Confirm cancel
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between">
            {cancel === "error" && (
              <span className="text-[11px] text-red-400">
                Cancel failed — try again.
              </span>
            )}
            {!matrix.cancelPending && (
              <button
                type="button"
                onClick={() => setCancel("confirm")}
                className="ml-auto text-[11px] font-semibold text-ink-500 hover:text-red-400 transition-colors"
              >
                Cancel subscription
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Gold (org owner) section — inline team management ─────────────── */
function GoldCard({
  org,
  demoMembers,
}: {
  org: NonNullable<MembershipSummary["goldOrg"]>;
  demoMembers?: MemberLite[];
}) {
  const pastDue = org.status === "PAST_DUE";
  const [members, setMembers] = useState<MemberLite[] | null>(
    demoMembers ?? null
  );
  const [teamError, setTeamError] = useState<string | null>(null);
  const [billingNote, setBillingNote] = useState<string | null>(null);
  const [handle, setHandle] = useState("");
  const [adding, setAdding] = useState(false);
  const [seats, setSeats] = useState(org.seats);
  const [monthlyUsd, setMonthlyUsd] = useState(org.monthlyUsd);

  // Lazy team fetch — same GET the org dashboard's server page uses.
  useEffect(() => {
    if (demoMembers) return;
    let cancelled = false;
    fetch(`/api/orgs/${org.slug}/members`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { members?: MemberLite[] } | null) => {
        if (!cancelled && data?.members) setMembers(data.members);
      })
      .catch(() => {
        // The list stays out. The team count falls back to the seat count,
        // and the dashboard link still opens the full list.
      });
    return () => {
      cancelled = true;
    };
  }, [org.slug, demoMembers]);

  async function add() {
    if (demoMembers) return; // preview never mutates
    const username = handle.trim().replace(/^@/, "");
    if (!username) return;
    setTeamError(null);
    setBillingNote(null);
    setAdding(true);
    try {
      const res = await fetch(`/api/orgs/${org.slug}/members`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(humanizeMemberError(data.error));
      setMembers((m) => {
        const cur = m ?? [];
        if (cur.some((x) => x.user.id === data.member.user.id)) return cur;
        return [data.member, ...cur];
      });
      setHandle("");
      if (data.billing) {
        setSeats(data.billing.seats);
        setMonthlyUsd(data.billing.monthlyUsd);
        setBillingNote(
          data.billing.billsAtNextRenewal
            ? `Bills at next renewal: $${data.billing.monthlyUsd}/mo (${data.billing.seats} seats).`
            : `Prorated now — new total $${data.billing.monthlyUsd}/mo.`
        );
      }
    } catch (e) {
      setTeamError((e as Error).message);
    } finally {
      setAdding(false);
    }
  }

  async function remove(memberId: string) {
    if (demoMembers) return;
    const before = members;
    setMembers((m) => (m ?? []).filter((x) => x.id !== memberId));
    setBillingNote(null);
    const res = await fetch(`/api/orgs/${org.slug}/members/${memberId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      setMembers(before);
      setTeamError("Couldn't remove — try again.");
    } else {
      setSeats((s) => Math.max(0, s - 1));
      setMonthlyUsd((m) => Math.max(99, m - 9));
    }
  }

  return (
    <div
      className={cn(
        "rounded-xl border bg-ink-950 p-3",
        pastDue ? "border-red-500/40" : "border-ink-700/70"
      )}
    >
      <div className="flex items-center gap-2.5">
        <VerifiedCheck size={20} title="Gold checkmark" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold text-white truncate">
            Gold · {org.name}
          </div>
          <div className="text-[11px] text-ink-400 tabular-nums">
            ${99} + {seats} × ${9} = ${monthlyUsd}/mo ·{" "}
            {org.method === "usdc" ? "USDC" : "Card"}
            {org.currentPeriodEnd &&
              !pastDue &&
              ` · ${org.method === "usdc" ? "paid through" : "renews"} ${fmtDate(org.currentPeriodEnd)}`}
          </div>
        </div>
        <span
          className={cn(
            "shrink-0 px-1.5 py-0.5 rounded-full border text-[10px] font-bold",
            pastDue
              ? "border-red-500/50 text-red-300"
              : "border-green-400/50 text-green-300"
          )}
        >
          {pastDue ? "PAST DUE" : "ACTIVE"}
        </span>
      </div>

      {(pastDue || org.renewalDue) && (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-2.5 py-1.5">
          <TriangleAlert size={12} className="shrink-0 text-yellow-400" />
          <span className="flex-1 text-[11px] text-yellow-200/90 leading-snug">
            {pastDue
              ? "Payment overdue — gold check + Δ badges are paused."
              : `USDC period ends ${fmtDate(org.currentPeriodEnd)} — renew to keep the badges live.`}
          </span>
          <Link
            href={`/orgs/${org.slug}/dashboard`}
            className="shrink-0 h-7 px-2.5 inline-flex items-center rounded-lg bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold transition"
          >
            Renew now
          </Link>
        </div>
      )}

      {/* Inline team management — same routes + validation as the org
          dashboard, panel-sized. */}
      <div className="mt-2.5 border-t border-ink-800 pt-2">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-wider text-ink-500 inline-flex items-center gap-1">
            <Users size={10} />
            Team ({members?.length ?? seats})
          </span>
          <Link
            href={`/orgs/${org.slug}/dashboard`}
            className="text-[10px] font-semibold text-ink-500 hover:text-green-300 transition-colors"
          >
            Full dashboard →
          </Link>
        </div>

        <div className="mt-1.5 flex gap-1.5">
          <div className="relative flex-1">
            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] text-ink-500">
              @
            </span>
            <input
              value={handle}
              onChange={(e) => setHandle(e.target.value.replace(/^@/, ""))}
              onKeyDown={(e) => e.key === "Enter" && void add()}
              placeholder="add by handle"
              spellCheck={false}
              autoComplete="off"
              className="w-full h-8 rounded-lg bg-ink-900 border border-ink-700 pl-6 pr-2 text-[11px] text-white placeholder:text-ink-600 outline-none focus:border-green-400/50 transition"
            />
          </div>
          <button
            type="button"
            onClick={() => void add()}
            disabled={adding || !handle.trim()}
            className="h-8 px-2.5 rounded-lg bg-green-500 hover:bg-green-400 text-black text-[11px] font-extrabold transition disabled:opacity-40 inline-flex items-center"
          >
            {adding ? <Loader2 size={11} className="animate-spin" /> : "Add"}
          </button>
        </div>
        {teamError && (
          <p className="mt-1 text-[10px] text-red-400">{teamError}</p>
        )}
        {billingNote && (
          <p className="mt-1 text-[10px] text-green-300">{billingNote}</p>
        )}

        {members && members.length > 0 && (
          <div className="mt-1.5 max-h-[132px] overflow-y-auto space-y-1 pr-0.5">
            {members.map((m) => (
              <div
                key={m.id}
                className="flex items-center gap-2 rounded-lg bg-ink-900/60 px-2 py-1"
              >
                <Avatar
                  src={m.user.avatarUrl}
                  alt={m.user.username}
                  size={20}
                />
                <span className="flex-1 min-w-0 truncate text-[11px] font-semibold text-white">
                  {m.user.displayName ?? m.user.username}{" "}
                  <span className="text-ink-500 font-normal">
                    @{m.user.username}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void remove(m.id)}
                  aria-label={`Remove @${m.user.username}`}
                  className="h-6 w-6 rounded-md inline-flex items-center justify-center text-ink-500 hover:text-red-400 hover:bg-white/[0.05] transition"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

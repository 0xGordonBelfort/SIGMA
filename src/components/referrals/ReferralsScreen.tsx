"use client";

// The Referrals screen — the wallet bubble's Referrals button lands
// here (/referrals). Two clearly-separated programs:
//
//   • BADGE subscriptions — recurring USD accrual from currently-ACTIVE
//     referred Matrix subs (39% of $18) and Gold orgs (20% of $99 +
//     $9 × ACTIVE seats), attributed via the per-purchase
//     Subscription/Organization.referrerId (signup Affiliate rows as
//     the legacy fallback). Server-computed, passed in as props.
//   • TOKEN trading — the DEX referral program's on-chain SOL earnings
//     + referee volumes, fetched from the existing
//     /api/wallet/referrals-summary endpoint (separate system, separate
//     math — presented side by side, never summed together).
//
// Plus claim v1: POST /api/affiliates/claim batches every pending
// AffiliatePayout into one USDC transfer (states: below-minimum,
// claims-not-configured "opening soon", underfunded, processing,
// success). The preview route feeds demo* props to freeze each state.
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  BadgeCheck,
  Check,
  Coins,
  Copy,
  ExternalLink,
  Gift,
  Loader2,
  Lock,
  TriangleAlert,
  Users,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import { EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  useBadgesLauncher,
  preloadBadgesStorefront,
} from "@/components/dock/BadgesDockView";

import {
  REFERRAL_SUB_PCT_MATRIX,
  REFERRAL_SUB_PCT_FOUNDER,
  REFERRAL_UNLOCK_LABEL,
  REFERRAL_DURATION_LABEL,
  REFERRAL_TRADE_LABEL,
  REFERRAL_TRADE_COINS,
} from "@/lib/referralProgram";

export interface BadgeReferralRow {
  key: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  tier: "MATRIX" | "GOLD";
  status: "ACTIVE" | "GRACE_PERIOD";
  /** USD accruing to the viewer per month from this referral. */
  monthlyUsd: number;
  orgName?: string | null;
  seats?: number;
}

export interface TokenReferralSummary {
  totals: {
    referredCount: number;
    launchVolumeSol: number;
    dexVolumeSol: number;
    dexEarningsSol: number;
    tradeEarningsUsd: number;
  };
  referred: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    joinedAt: string;
    launchVolumeSol: number;
    dexVolumeSol: number;
  }[];
}

export interface ReferralsScreenProps {
  /** Null when the program is locked for this viewer. */
  referralUrl: string | null;
  /** Server-resolved entitlement ($18 Matrix or a $9 Delta seat). When
   *  false the share link is withheld — the payout writers would refuse to
   *  pay on it — but every earned figure below still renders. */
  programAccess: boolean;
  badgeMonthlyUsd: number;
  badgeRows: BadgeReferralRow[];
  pendingCents: number;
  paidCents: number;
  /** Claimed rows not yet settled (`processing`): in flight, or an
   *  unknown-outcome claim under review. Shown on its own line so the
   *  money never vanishes from every total. */
  processingCents?: number;
  /** Preview-only: token summary without hitting the API. */
  demoToken?: TokenReferralSummary;
  /** Preview-only: freeze the claim card in one state. */
  demoClaim?: "not_configured" | "below_min" | "processing" | "success";
  /** Preview-only: render just the claim card (state gallery). */
  claimOnly?: boolean;
}

function usd(n: number): string {
  return `$${n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function ReferralsScreen({
  referralUrl,
  programAccess,
  badgeMonthlyUsd,
  badgeRows,
  pendingCents,
  paidCents,
  processingCents = 0,
  demoToken,
  demoClaim,
  claimOnly = false,
}: ReferralsScreenProps) {
  // USD-first: figures at the live rate; withheld when down.
  const { price: refSolUsd } = useSolUsd();
  const [copied, setCopied] = useState(false);
  const [token, setToken] = useState<TokenReferralSummary | null>(
    demoToken ?? null
  );
  const [tokenState, setTokenState] = useState<"loading" | "ready" | "error">(
    demoToken ? "ready" : "loading"
  );

  useEffect(() => {
    if (demoToken) return;
    let cancelled = false;
    setTokenState("loading");
    fetch("/api/wallet/referrals-summary")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: TokenReferralSummary) => {
        if (cancelled) return;
        setToken(data);
        setTokenState("ready");
      })
      .catch(() => !cancelled && setTokenState("error"));
    return () => {
      cancelled = true;
    };
  }, [demoToken]);

  const copy = async () => {
    try {
      if (!referralUrl) return;
      await navigator.clipboard.writeText(referralUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard denied — no-op */
    }
  };

  // Preview state-gallery mode — just the claim card.
  if (claimOnly) {
    return (
      <ClaimCard
        pendingCents={pendingCents}
        paidCents={paidCents}
        processingCents={processingCents}
        demoClaim={demoClaim}
      />
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-6">
      {/* ── Header + link ─────────────────────────────────────────── */}
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight inline-flex items-center gap-2">
          <Gift size={22} className="text-green-400" />
          Referrals
        </h1>
        <p className="text-sm text-ink-300 mt-1">
          Share your link — earn {REFERRAL_SUB_PCT_MATRIX}% of every Matrix
          payment, {REFERRAL_SUB_PCT_FOUNDER}% of every org payment, and{" "}
          {REFERRAL_TRADE_LABEL} when they trade {REFERRAL_TRADE_COINS}. Paid{" "}
          {REFERRAL_DURATION_LABEL}.
        </p>
        {programAccess && referralUrl ? (
          <div className="mt-3 flex gap-2">
            <div className="flex-1 h-10 rounded-xl bg-[#151815] border border-[#232723] px-4 flex items-center font-mono text-[12px] text-ink-200 truncate">
              {referralUrl}
            </div>
            <button
              type="button"
              onClick={copy}
              className="h-10 px-4 rounded-xl bg-green-500 hover:bg-green-400 text-black text-sm font-extrabold inline-flex items-center gap-1.5 transition"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        ) : (
          /* Locked — no link is issued, so no copy control is rendered
             (a disabled button copying nothing would be a dead control).
             Everything already earned still shows below. */
          <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-[#232723] bg-[#151815] px-3.5 py-3">
            <Lock size={15} className="mt-0.5 shrink-0 text-ink-400" />
            <p className="text-[12px] text-ink-300 leading-relaxed">
              Your referral link is locked. {REFERRAL_UNLOCK_LABEL}. Anything
              you have already earned stays yours and is still claimable
              below.
            </p>
          </div>
        )}
      </div>

      {/* ── Program totals — two SEPARATE programs, never summed ──── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Badge subscriptions.
            `badgeMonthlyUsd` is a FORWARD PROJECTION — what the currently
            ACTIVE referred subscriptions would pay over the next month — not
            money already earned. Earned money is the ClaimCard below
            (pending + claimed lifetime), which is the only place a dollar
            figure here is real.
            When the program is LOCKED that projection will not be paid at
            all: the payout writers evaluate the entitlement gate at
            payout-write time, so new accrual is stopped the moment the badge
            lapses. Rendering it as live "/mo recurring" income promised a
            locked referrer money they will never receive, so the tile goes
            muted + PAUSED and says why. The accrued figures below stay
            untouched — lapse is perk-only and /api/affiliates/claim is
            deliberately ungated. */}
        <div className="rounded-2xl border border-[#232723] bg-[#151815] p-4">
          <div className="text-[10px] uppercase tracking-[0.14em] text-ink-400 font-bold inline-flex items-center gap-1.5">
            {programAccess ? (
              <BadgeCheck size={12} className="text-green-400" />
            ) : (
              <Lock size={12} className="text-ink-400" />
            )}
            Badge subscriptions
          </div>
          <div
            className={cn(
              "mt-1 text-2xl font-extrabold tabular-nums",
              programAccess ? "text-green-300" : "text-ink-400"
            )}
          >
            {usd(badgeMonthlyUsd)}
            <span className="text-[13px] font-bold text-ink-400"> /mo</span>
            {!programAccess && (
              <span className="ml-2 align-middle text-[10px] uppercase tracking-[0.12em] font-extrabold text-yellow-300/90">
                paused
              </span>
            )}
          </div>
          {programAccess ? (
            <p className="text-[11px] text-ink-400 mt-1">
              Projected from {badgeRows.length} active referred{" "}
              {badgeRows.length === 1 ? "subscription" : "subscriptions"} —{" "}
              {REFERRAL_SUB_PCT_MATRIX}% Matrix · {REFERRAL_SUB_PCT_FOUNDER}%
              org. What you have actually earned is under Pending rewards
              below.
            </p>
          ) : (
            <p className="text-[11px] text-ink-400 mt-1">
              Paused — projected from {badgeRows.length} active referred{" "}
              {badgeRows.length === 1 ? "subscription" : "subscriptions"}, but
              new accrual is stopped, so none of it is being paid.{" "}
              {REFERRAL_UNLOCK_LABEL} — restore either one and accrual resumes.
              Anything you already earned is unaffected and still claimable
              below.
            </p>
          )}
        </div>
        <div className="rounded-2xl border border-[#232723] bg-[#151815] p-4">
          <div className="text-[10px] uppercase tracking-[0.14em] text-ink-400 font-bold inline-flex items-center gap-1.5">
            <Coins size={12} className="text-amber-300" />
            Token trading
          </div>
          {tokenState === "loading" ? (
            <div className="mt-2 h-7 w-28 rounded bg-[#1e221e] animate-pulse" />
          ) : tokenState === "error" ? (
            <p className="mt-2 text-[12px] text-ink-400">
              Couldn&apos;t load — refresh to retry.
            </p>
          ) : (
            <>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-amber-300">
                {(token?.totals.dexEarningsSol ?? 0) > 0 && refSolUsd == null
                  ? "—"
                  : usd(
                      (token?.totals.dexEarningsSol ?? 0) * (refSolUsd ?? 0) +
                        (token?.totals.tradeEarningsUsd ?? 0)
                    )}{" "}
                <span className="text-[13px] font-bold text-ink-400">
                  earned
                </span>
              </div>
              <p className="text-[11px] text-ink-400 mt-1">
                {REFERRAL_TRADE_LABEL} when your{" "}
                {token?.totals.referredCount ?? 0} referee
                {(token?.totals.referredCount ?? 0) === 1 ? "" : "s"} trade{" "}
                {REFERRAL_TRADE_COINS}.
              </p>
            </>
          )}
        </div>
      </div>

      {/* ── Claim card ────────────────────────────────────────────── */}
      <ClaimCard
        pendingCents={pendingCents}
        paidCents={paidCents}
        processingCents={processingCents}
        demoClaim={demoClaim}
      />

      {/* ── Get verified ──────────────────────────────────────────── */}
      <VerificationCards />

      {/* ── Badge referrals ───────────────────────────────────────── */}
      <section>
        <h2 className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-ink-300 mb-2 inline-flex items-center gap-1.5">
          <BadgeCheck size={13} className="text-green-400" />
          Active badge referrals
          {/* Same projection, per row. If the tile above is paused these
              per-row "/mo" figures are paused too — say so once here rather
              than let three green numbers imply live income. */}
          {!programAccess && badgeRows.length > 0 && (
            <span className="text-[10px] font-bold tracking-[0.12em] text-yellow-300/90">
              · PAUSED
            </span>
          )}
        </h2>
        {badgeRows.length === 0 ? (
          <EmptyRow text="No active badge subscriptions are attributed to you yet — they appear the moment a referred purchase goes live." />
        ) : (
          <div className="space-y-1.5">
            {badgeRows.map((r) => (
              <Link
                key={r.key}
                href={`/profile/${r.username}`}
                className="flex items-center gap-3 rounded-2xl border border-[#232723] bg-[#151815] hover:bg-[#1e221e] transition px-3 py-2.5"
              >
                <Avatar src={r.avatarUrl} alt={r.username} size={34} />
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-bold truncate">
                    {r.displayName ?? r.username}
                    <span className="text-ink-400 font-semibold">
                      {" "}
                      @{r.username}
                    </span>
                  </div>
                  <div className="text-[11px] text-ink-400 truncate">
                    {r.tier === "MATRIX"
                      ? "Matrix · $18/mo"
                      : `Gold · ${r.orgName ?? "organization"}${
                          typeof r.seats === "number"
                            ? ` · ${r.seats} seat${r.seats === 1 ? "" : "s"}`
                            : ""
                        }`}
                    {r.status === "GRACE_PERIOD" && (
                      <span className="text-yellow-400"> · grace period</span>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div
                    className={cn(
                      "text-[13px] font-extrabold tabular-nums",
                      programAccess ? "text-green-300" : "text-ink-400"
                    )}
                  >
                    +{usd(r.monthlyUsd)}
                  </div>
                  <div className="text-[10px] text-ink-500">
                    {programAccess ? "/mo" : "/mo paused"}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* ── Token referrals ───────────────────────────────────────── */}
      <section>
        <h2 className="text-[13px] font-extrabold uppercase tracking-[0.12em] text-ink-300 mb-2 inline-flex items-center gap-1.5">
          <Coins size={13} className="text-amber-300" />
          Token referrals
        </h2>
        {tokenState === "loading" ? (
          <div className="space-y-1.5">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="h-[54px] rounded-2xl border border-[#232723] bg-[#151815] animate-pulse"
              />
            ))}
          </div>
        ) : tokenState === "error" || !token ? (
          <EmptyRow text="Couldn't load token referrals — refresh to retry." />
        ) : token.referred.length === 0 ? (
          <EmptyRow text="Nobody has joined through your link yet — token referral earnings start with their first swap." />
        ) : (
          <div className="space-y-1.5">
            {token.referred.map((r) => (
              <Link
                key={r.username}
                href={`/profile/${r.username}`}
                className="flex items-center gap-3 rounded-2xl border border-[#232723] bg-[#151815] hover:bg-[#1e221e] transition px-3 py-2.5"
              >
                <Avatar src={r.avatarUrl} alt={r.username} size={34} />
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-bold truncate">
                    {r.displayName ?? r.username}
                    <span className="text-ink-400 font-semibold">
                      {" "}
                      @{r.username}
                    </span>
                  </div>
                  <div className="text-[11px] text-ink-400">
                    joined {new Date(r.joinedAt).toLocaleDateString()}
                  </div>
                </div>
                <div className="text-right shrink-0 text-[11px] text-ink-300 tabular-nums">
                  <div>
                    {refSolUsd != null
                      ? `$${Math.round(r.dexVolumeSol * refSolUsd).toLocaleString()}`
                      : "—"}{" "}
                    DEX vol
                  </div>
                  <div className="text-ink-500">
                    {refSolUsd != null
                      ? `$${Math.round(r.launchVolumeSol * refSolUsd).toLocaleString()}`
                      : "—"}{" "}
                    launch vol
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/* ── ClaimCard ──────────────────────────────────────────────────────
 * Claim v1 — one button, every state honest:
 *   below $10  → disabled + progress hint
 *   ready      → POST /api/affiliates/claim
 *   503 CLAIMS_NOT_CONFIGURED → "opening soon" (payouts wallet unset)
 *   503 PAYOUTS_UNDERFUNDED   → try later
 *   409 / 429  → in-flight / slow down
 *   202        → processing (tx broadcast, outcome pending — support)
 *   200        → success + explorer link                              */
function ClaimCard({
  pendingCents: serverPendingCents,
  paidCents: serverPaidCents,
  processingCents: serverProcessingCents,
  demoClaim,
}: {
  pendingCents: number;
  paidCents: number;
  processingCents: number;
  demoClaim?: ReferralsScreenProps["demoClaim"];
}) {
  // The figures are server props; a claim this session moves money between
  // them locally so the header never re-advertises a just-claimed balance
  // as pending (a reload re-reads the server's truth).
  const [moved, setMoved] = useState<{ paid: number; processing: number }>({
    paid: 0,
    processing: 0,
  });
  const pendingCents = Math.max(
    0,
    serverPendingCents - moved.paid - moved.processing
  );
  const paidCents = serverPaidCents + moved.paid;
  const processingCents = serverProcessingCents + moved.processing;
  type State =
    | { s: "idle" }
    | { s: "busy" }
    | { s: "success"; sig: string; cents: number }
    | { s: "processing"; sig: string | null }
    | { s: "error"; message: string; soon?: boolean };
  const [state, setState] = useState<State>(() =>
    demoClaim === "not_configured"
      ? {
          s: "error",
          soon: true,
          message:
            "Claims are opening soon — payouts are being configured. Your pending balance is safe and keeps accruing.",
        }
      : demoClaim === "processing"
        ? { s: "processing", sig: "5DemoSig11111111111111111111111111111111111" }
        : demoClaim === "success"
          ? {
              s: "success",
              sig: "5DemoSig11111111111111111111111111111111111",
              cents: pendingCents,
            }
          : { s: "idle" }
  );

  const belowMin = demoClaim === "below_min" || pendingCents < 1000;

  async function claim() {
    if (state.s === "busy" || belowMin || demoClaim) return;
    setState({ s: "busy" });
    try {
      const res = await fetch("/api/affiliates/claim", { method: "POST" });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        signature?: string;
        claimedCents?: number;
        status?: string;
      } | null;
      // 202 FIRST: the unknown-outcome reply is also res.ok and also
      // carries a signature — it must never read as a completed claim.
      if (res.status === 202 || data?.status === "processing") {
        setMoved((m) => ({ ...m, processing: m.processing + pendingCents }));
        setState({ s: "processing", sig: data?.signature ?? null });
        return;
      }
      if (res.status === 200 && data?.signature) {
        const cents = data.claimedCents ?? pendingCents;
        setMoved((m) => ({ ...m, paid: m.paid + cents }));
        setState({ s: "success", sig: data.signature, cents });
        return;
      }
      if (data?.error === "CLAIMS_NOT_CONFIGURED") {
        setState({
          s: "error",
          soon: true,
          message:
            "Claims are opening soon — payouts are being configured. Your pending balance is safe and keeps accruing.",
        });
        return;
      }
      setState({
        s: "error",
        message:
          data?.error === "PAYOUTS_UNDERFUNDED"
            ? "The payout wallet is being topped up — try again shortly."
            : data?.error === "CLAIM_IN_PROGRESS"
              ? "A claim is already in flight — give it a moment."
              : data?.error === "RATE_LIMITED"
                ? "Too many claim attempts — try again in a bit."
                : data?.error === "NO_PAYOUT_WALLET"
                  ? "Connect your Sigma Wallet first — payouts need a destination."
                  : "Claim failed — nothing was sent. Try again.",
      });
    } catch {
      setState({ s: "error", message: "Network error — try again." });
    }
  }

  return (
    <div className="rounded-2xl border border-green-500/30 bg-gradient-to-br from-green-500/10 via-green-500/5 to-transparent p-4">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex-1 min-w-[180px]">
          <div className="text-[10px] uppercase tracking-[0.14em] text-ink-400 font-bold">
            Pending rewards
          </div>
          <div className="text-3xl font-extrabold tabular-nums text-white">
            {usd(pendingCents / 100)}
          </div>
          <div className="text-[11px] text-ink-400 mt-0.5 tabular-nums">
            {usd(paidCents / 100)} claimed lifetime · paid in USDC to your
            Sigma Wallet
          </div>
          {processingCents > 0 && (
            <div className="text-[11px] text-yellow-300/90 mt-0.5 tabular-nums">
              {usd(processingCents / 100)} in flight / under review — locked
              until the transfer settles, never paid twice
            </div>
          )}
        </div>
        {state.s === "success" ? (
          <div className="text-right">
            <div className="inline-flex items-center gap-1.5 text-green-300 text-[13px] font-extrabold">
              <Check size={14} strokeWidth={3} />
              {usd(state.cents / 100)} claimed
            </div>
            <a
              href={`https://explorer.solana.com/tx/${state.sig}${EXPLORER_CLUSTER_PARAM}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 flex items-center justify-end gap-1 text-[11px] text-ink-300 hover:text-white font-mono"
            >
              <ExternalLink size={11} />
              {state.sig.slice(0, 8)}…
            </a>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void claim()}
            disabled={state.s === "busy" || belowMin || state.s === "processing"}
            className={cn(
              "h-11 px-6 rounded-xl bg-green-500 text-black text-[14px] font-extrabold inline-flex items-center gap-2 transition-all duration-150 ease-out",
              state.s === "busy"
                ? "opacity-70 cursor-wait"
                : belowMin || state.s === "processing"
                  ? "opacity-40 cursor-not-allowed"
                  : "hover:bg-green-400 active:scale-[0.97]"
            )}
          >
            {state.s === "busy" ? (
              <>
                <Loader2 size={15} className="animate-spin" />
                Claiming…
              </>
            ) : (
              <>Claim {usd(pendingCents / 100)}</>
            )}
          </button>
        )}
      </div>
      {belowMin && state.s === "idle" && (
        <p className="mt-2 text-[11px] text-ink-400">
          Claims open at $10.00 — {usd(Math.max(0, 10 - pendingCents / 100))}{" "}
          to go.
        </p>
      )}
      {state.s === "processing" && (
        <p className="mt-2 text-[11px] text-yellow-300/90 flex items-start gap-1.5">
          <TriangleAlert size={12} className="mt-0.5 shrink-0" />
          The payout was broadcast but confirmation didn&apos;t come back —
          it usually settles within a minute. Your rows are locked (never
          paid twice); support finalizes any stragglers.
          {state.sig && (
            <a
              href={`https://explorer.solana.com/tx/${state.sig}${EXPLORER_CLUSTER_PARAM}`}
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-mono"
            >
              {state.sig.slice(0, 8)}…
            </a>
          )}
        </p>
      )}
      {state.s === "error" && (
        <p
          className={cn(
            "mt-2 text-[11px]",
            state.soon ? "text-ink-300" : "text-red-400"
          )}
          role={state.soon ? undefined : "alert"}
        >
          {state.message}
        </p>
      )}
    </div>
  );
}


/* ══════════════════════════════════════════════════════════════════════
   VERIFICATION
   ══════════════════════════════════════════════════════════════════════ */

/** The three badge tiers, as a cue-card row.
 *
 *  ⚠️ IT REUSES THE LEFT NAV'S FLOW RATHER THAN RE-IMPLEMENTING IT.
 *  `useBadgesLauncher` is the same hook the nav's Organizations tile calls,
 *  and it carries the platform's ORB-TO-DOCK rule with it: the storefront
 *  takes over the Docking Station where one exists (>=1200px on a dock route)
 *  and falls back to the floating modal everywhere else. A second purchase
 *  surface here would have to re-earn all of that and would drift from it.
 *
 *  ⚠️ DELTA IS CONDITIONAL, NOT UNBUILT. A Delta seat is $9/mo and only
 *  available to a holder of an organizational badge — plus $9 per employee
 *  or team member. The condition is EVALUATED: /api/me/subscriptions'
 *  `goldOrg` (owner-only, the same read BadgesModal makes) — an ACTIVE org
 *  owner gets a live card into their org dashboard, where seats are added
 *  (BadgesModal's own "Manage your team" path). Everyone else sees the
 *  precondition instead of a flow that would refuse. */
/** ⚠️ A LITERAL, AND IT HAS TO BE ONE HERE. The canonical figure is
 *  `SUBSCRIPTION_PRICE_USD` in lib/stripe.ts, but that module is server-side
 *  (it reads `process.env.SUBSCRIPTION_PRICE_USD`, which is NOT NEXT_PUBLIC_
 *  and so resolves to the 18 default in any browser bundle) and importing it
 *  into a client component would pull the Stripe SDK with it. If the price
 *  ever moves, it moves in lib/stripe.ts and here. */
const MATRIX_PRICE_USD = 18;

function VerificationCards() {
  const badges = useBadgesLauncher();
  const [ownedOrgSlug, setOwnedOrgSlug] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/me/subscriptions")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (data: { goldOrg?: { slug: string; status: string } | null } | null) => {
          if (cancelled) return;
          const org = data?.goldOrg;
          setOwnedOrgSlug(org && org.status === "ACTIVE" ? org.slug : null);
        }
      )
      .catch(() => {
        /* stays locked — the precondition copy is still accurate */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const TIERS: {
    key: string;
    name: string;
    price: string;
    line: string;
    available: boolean;
  }[] = [
    {
      key: "matrix",
      name: "Matrix",
      price: `$${MATRIX_PRICE_USD}/mo`,
      line: "Personal verification, and the badge the referral program pays on.",
      available: true,
    },
    {
      key: "gold",
      name: "Gold · organizational",
      price: "$99/mo",
      line: "Verifies an organization. $9 per seat on top.",
      available: true,
    },
    {
      key: "delta",
      name: "Team Delta",
      price: "$9/mo",
      line: "Per seat, and only once you hold an organizational badge.",
      available: ownedOrgSlug !== null,
    },
  ];

  return (
    <section className="mt-8">
      <div className="mb-3 flex flex-wrap items-center gap-2.5">
        <BadgeCheck size={18} className="text-ink-400" />
        <h3 className="text-lg font-bold text-white">Get verified</h3>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-3">
        {TIERS.map((t) =>
          t.key === "delta" && ownedOrgSlug ? (
            <Link
              key={t.key}
              href={`/orgs/${ownedOrgSlug}/dashboard`}
              className={cn(
                "flex flex-col rounded-2xl border p-4 text-left transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
                "border-[#232723] bg-[#151815] hover:border-[#3a413a]"
              )}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13.5px] font-bold text-white">
                  {t.name}
                </span>
                <span className="shrink-0 text-[12.5px] font-bold tabular-nums text-ink-300">
                  {t.price}
                </span>
              </div>
              <p className="mt-1.5 text-[11.5px] leading-snug text-ink-400">
                {t.line}
              </p>
              <span className="mt-3 text-[11.5px] font-bold text-green-400">
                Add team seats →
              </span>
            </Link>
          ) : (
          <button
            key={t.key}
            type="button"
            disabled={!t.available}
            onClick={badges.open}
            onMouseEnter={preloadBadgesStorefront}
            onFocus={preloadBadgesStorefront}
            className={cn(
              "flex flex-col rounded-2xl border p-4 text-left transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
              t.available
                ? "border-[#232723] bg-[#151815] hover:border-[#3a413a]"
                : "cursor-not-allowed border-[#232723] bg-[#151815] opacity-50"
            )}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[13.5px] font-bold text-white">
                {t.name}
              </span>
              <span className="shrink-0 text-[12.5px] font-bold tabular-nums text-ink-300">
                {t.price}
              </span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-snug text-ink-400">
              {t.line}
            </p>
            <span
              className={cn(
                "mt-3 text-[11.5px] font-bold",
                t.available ? "text-green-400" : "text-ink-500"
              )}
            >
              {t.available ? "Start verification →" : "Needs an org badge"}
            </span>
          </button>
          )
        )}
      </div>
      {badges.modal}
    </section>
  );
}


function EmptyRow({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-[#232723] bg-[#151815] px-4 py-6 text-center text-[12px] text-ink-400">
      <Users size={18} className="mx-auto mb-2 text-ink-500" />
      {text}
    </div>
  );
}

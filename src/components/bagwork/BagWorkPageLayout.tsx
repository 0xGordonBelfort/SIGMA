"use client";

// Bag Work — client page shell. Owns tab/filter/search state, dispatches
// bounty actions to the API + refetches, hosts the post/abandon/submit
// modals, and registers the Top Earners rail into the AppShell right slot
// (useRightRailOverride), exactly like PredictionMarketsPageLayout.

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Search, X, Plus, Lock } from "lucide-react";
import { PublicKey } from "@solana/web3.js";
import { useRightRailOverride } from "@/components/nav/RightRailOverrideContext";
import { cn } from "@/lib/utils";
import { formatUsd } from "@/lib/bagwork/format";
import { ixRedeem, ixRefund, sendBountyTx, isBagworkEscrowConfigured } from "@/lib/bagwork/escrow";
import type { BagWorkEligibility, BountyCurrency, BountyVM, HighestOpenVM, RecentPayoutVM, TopEarnerVM } from "@/lib/bagwork/types";
import { BagWorkHero, type HeroStat } from "./BagWorkHero";
import { BagWorkRightRail } from "./BagWorkRightRail";
import { BountyCard, type BountyActionKind } from "./BountyCard";
import { BountyActionModal, type ActionModalMode, type ActionModalPayload } from "./BountyActionModal";
import { PostBountyModal } from "./PostBountyModal";
import { SubmissionsModal } from "./SubmissionsModal";
import { EmptyMark } from "@/components/ui/EmptyList";

type Tab = "available" | "mine";
type CurrencyFilter = "all" | BountyCurrency;

const SUCCESS: Partial<Record<BountyActionKind, string>> = {
  claim: "You're on it — your clock is running",
  redeem: "Share redeemed",
  cancel: "Bounty canceled",
};

const ERR: Record<string, string> = {
  ALREADY_CLAIMED_BY_YOU: "You already have a live claim here.",
  SLOTS_FULL: "All winner slots are taken.",
  NOT_FUNDED: "This bounty isn't funded yet.",
  NOT_OPEN: "This bounty is closed.",
  OWN_BOUNTY: "You can't claim your own bounty.",
  NO_ACTIVE_CLAIM: "Your work window ended or the claim is gone.",
  NO_LIVE_CLAIM: "You don't have a live claim here.",
  ALREADY_WON: "You already won a share of this bounty.",
  NOT_POSTER: "Only the poster can do that.",
  FORBIDDEN: "Only the poster can do that.",
  NOT_APPROVED: "Your submission isn't approved yet.",
  NOT_SUBMITTED: "That submission was withdrawn or already handled.",
  CLAIMS_IN_FLIGHT: "Workers are on this bounty — decline submissions you won't approve, or wait for active workers.",
  DECLINED: "The poster declined your submission on this bounty.",
  PAST_ESCROW_DEADLINE: "Not enough time left — this bounty's escrow deadline lands before your work window would end.",
  APPROVED_ONCHAIN: "The poster already approved you on chain — redeem your share instead.",
  SETTLE_FAILED: "Couldn't record that just now — your transaction is saved, retry in a moment.",
  ESCROW_NOT_DEPLOYED: "Escrow is unavailable on this network right now — try again shortly.",
  ALREADY_SETTLED: "That share was already settled.",
  BAD_STATE: "That action isn't available anymore — refresh and try again.",
  INVALID_BODY: "That input didn't validate — check the link is a full URL.",
  EMPTY_SUBMISSION: "Add a link or a note to submit.",
  REASON_REQUIRED: "Add a short reason first.",
  NOT_FOUND: "That bounty no longer exists.",
  SIGNATURE_REQUIRED: "The payout transaction signature is missing.",
  SIGNATURE_REUSED: "That transaction was already used.",
  SIGNATURE_NOT_YOURS: "That transaction settled a different winner's share — refresh and try again.",
  DB_NOT_READY: "The bounty board isn't provisioned yet.",
  UNAUTHORIZED: "Sign in to do that.",
  RATE_LIMITED: "Slow down a moment, then try again.",
  INTERNAL: "Something went wrong on our side — try again.",
};

function prettyErr(data: { error?: string; message?: string }): string {
  if (data.error && ERR[data.error]) return ERR[data.error];
  return data.message ?? data.error ?? "Something went wrong.";
}

function SegTab({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "h-9 rounded-xl px-4 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
        active
          ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
          : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
      )}
    >
      {label}
      <span className="ml-1.5 tabular-nums opacity-55">{count}</span>
    </button>
  );
}

function Chip({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-sm font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
        active
          ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
          : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
      )}
    >
      {label}
    </button>
  );
}

export function BagWorkPageLayout({
  initialAvailable,
  initialMine,
  earners,
  highestOpen,
  recentPayouts,
  eligibility,
  embedded = false,
  search: externalSearch = "",
}: {
  initialAvailable: BountyVM[];
  initialMine: BountyVM[];
  earners: TopEarnerVM[];
  highestOpen: HighestOpenVM[];
  recentPayouts: RecentPayoutVM[];
  eligibility: BagWorkEligibility;
  /** Mounted as the Bag Work TAB of /diamonds rather than as its own page
   *  (founder 2026-10-11 — the board no longer has a route of its own).
   *
   *  Two things must not come along, and they are the same two DashboardView
   *  suppresses when /portfolio embeds it: the `mx-auto max-w-[1180px]`
   *  column (the host already opened one — nesting re-centres this content
   *  inside it and the two never agree at the edges) and the 432px right
   *  rail, which on /diamonds would land as a SIBLING of the 544px dock
   *  column and crush the middle. */
  embedded?: boolean;
  /** The HOST's search box, ANDed with this board's own — the /diamonds
   *  header owns one shared "Search…" field across all five tabs, and the
   *  AuctionsView pattern is to take it as a prop rather than hide the box
   *  on this tab. Hiding it would change the header row's justify-center
   *  geometry, which is measured. Empty string = no external filter. */
  search?: string;
}) {
  const [available, setAvailable] = useState(initialAvailable);
  const [mine, setMine] = useState(initialMine);
  const [tab, setTab] = useState<Tab>("available");
  const [currency, setCurrency] = useState<CurrencyFilter>("all");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [postOpen, setPostOpen] = useState(false);
  const [fundBounty, setFundBounty] = useState<BountyVM | null>(null);
  const [reviewing, setReviewing] = useState<BountyVM | null>(null);
  const [action, setAction] = useState<{ mode: ActionModalMode; bounty: BountyVM } | null>(null);
  const [flash, setFlash] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);

  const flashMsg = useCallback((msg: string, kind: "ok" | "err" = "ok") => {
    setFlash({ msg, kind });
    window.setTimeout(() => setFlash(null), 2400);
  }, []);

  const openPost = useCallback(() => setPostOpen(true), []);

  const refetch = useCallback(async () => {
    try {
      const res = await fetch("/api/bagwork/bounties", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { available: BountyVM[]; mine: BountyVM[] };
      setAvailable(data.available ?? []);
      setMine(data.mine ?? []);
    } catch {
      /* keep current state on transient failure */
    }
  }, []);

  // ── STASHED REFUND SIGNATURES, PER BOUNTY ──
  // A refund that confirmed on chain but whose cancel POST did not record it
  // (a worker claimed mid-confirm, a network drop, a closed tab) lives only in
  // localStorage. BountyCard needs to know, so it can offer "Finish cancel"
  // even when live claims hide the normal Cancel button. Rescanned whenever
  // the board's rows change and after every action (the stash is written and
  // cleared inside doSimpleAction, which does not always refetch).
  const [cancelStashed, setCancelStashed] = useState<ReadonlySet<string>>(() => new Set());
  const rescanCancelStashes = useCallback(() => {
    const ids = new Set<string>();
    try {
      for (const b of [...available, ...mine]) {
        if (b.viewerIsPoster && window.localStorage.getItem(`sigma:bagwork:cancel:${b.id}`)) {
          ids.add(b.id);
        }
      }
    } catch {
      /* localStorage unavailable — nothing to resume */
    }
    setCancelStashed(ids);
  }, [available, mine]);
  useEffect(() => {
    rescanCancelStashes();
  }, [rescanCancelStashes]);

  // Register the Top Earners rail into the AppShell right slot.
  const { setRightRail } = useRightRailOverride();
  useEffect(() => {
    /* ⚠️ NOT WHILE EMBEDDED. AppShell renders DockColumn and RightRailSlot as
       PEERS of <main> in one flex row, so on /diamonds this would put nav +
       main + a 544px dock + a 432px rail on the same row. It would survive
       only because the rail defaults closed — and the moment a viewer opened
       it the middle column would be crushed. The wrapper is also `h-screen`
       inside a fixed-pane row that is only calc(100vh-60px), so it overflows
       by the shell bar's height.

       Nothing is lost by computation: `earners` still feeds the hero stats. */
    if (embedded) return;
    setRightRail(
      <div className="hidden xl:flex shrink-0 w-[432px] sticky top-0 h-screen p-4 pl-2">
        <BagWorkRightRail
          earners={earners}
          highestOpen={highestOpen}
          recentPayouts={recentPayouts}
          eligibility={eligibility}
        />
      </div>
    );
    return () => setRightRail(null);
  }, [setRightRail, earners, highestOpen, recentPayouts, eligibility, embedded]);

  /** For on-chain-funded bounties, redeem/cancel must move the money on the
   *  program FIRST (worker-signed redeem / poster-signed refund); the API
   *  then verifies the signature (discriminator + PDA + caller-bind) and
   *  mirrors the DB. Returns the body for the follow-up POST.
   *
   *  Crash-safety: the confirmed signature is persisted BEFORE it's returned
   *  and re-used on a retry instead of re-signing — a redeem/refund closes
   *  its ticket/vault, so re-signing would fail on-chain and a fresh
   *  re-approval could double-pay. The stash is cleared once the DB mirrors. */
  async function onChainStep(kind: BountyActionKind, bounty: BountyVM): Promise<string> {
    if (!(bounty.onChainEscrow && isBagworkEscrowConfigured()) || (kind !== "redeem" && kind !== "cancel")) {
      return "{}";
    }
    const stashKey = `sigma:bagwork:${kind}:${bounty.id}`;
    try {
      const pending = window.localStorage.getItem(stashKey);
      if (pending) return JSON.stringify({ signature: pending }); // resume a landed-but-unmirrored tx
    } catch {
      /* localStorage unavailable — sign fresh */
    }

    const signer = (globalThis as { __sigmaWalletSigner__?: { address: string } | null })
      .__sigmaWalletSigner__;
    if (!signer) throw new Error("Connect your wallet to sign this transaction.");
    const mint = bounty.reward.mint ? new PublicKey(bounty.reward.mint) : null;
    const me = new PublicKey(signer.address);

    let signature: string;
    if (kind === "redeem") {
      // Worker pulls their share: the program pays ONLY the approved ticket's
      // claimer, so the signer must be the wallet the poster approved.
      if (!bounty.posterWallet) throw new Error("This bounty's poster has no wallet on file.");
      try {
        signature = await sendBountyTx(
          [
            ixRedeem({
              bountyId: bounty.id,
              claimer: me,
              poster: new PublicKey(bounty.posterWallet),
              payer: me,
              mint,
            }),
          ],
          signer.address
        );
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/AccountNotInitialized|could not find account/i.test(msg)) {
          throw new Error("No on-chain approval found for your wallet — the poster needs to approve you first.");
        }
        throw e;
      }
    } else {
      // Poster reclaims custody: the program refunds ONLY bounty.poster,
      // which is exactly the signing wallet here.
      signature = await sendBountyTx(
        [ixRefund({ bountyId: bounty.id, caller: me, poster: me, mint })],
        signer.address
      );
    }
    try {
      window.localStorage.setItem(stashKey, signature); // money moved — never re-sign
    } catch {
      /* best effort */
    }
    return JSON.stringify({ signature });
  }

  async function doSimpleAction(kind: BountyActionKind, bounty: BountyVM) {
    setBusyId(bounty.id);
    try {
      // ── ASK BEFORE SIGNING A REFUND ──
      // onChainStep below SENDS AND CONFIRMS ixRefund, emptying the escrow,
      // and only then does the POST reach the server's checks. But the "no
      // worker gets stiffed" rule lives only in Postgres — the program lets a
      // poster refund whenever nobody is approved — and `canCancel` comes from
      // the last refetch on a board with no polling at all, so an open tab's
      // claim count is arbitrarily stale.
      //
      // A worker claiming while the refund confirmed therefore produced: money
      // returned on chain, the POST 409ing CLAIMS_IN_FLIGHT before any write,
      // and the row left OPEN/FUNDED with refundTxSig null — the board still
      // advertising escrow that no longer exists, more workers free to claim
      // it, and approve failing with WrongState.
      //
      // The preflight re-runs those checks server-side WITHOUT writing, so the
      // window shrinks from the lifetime of a stale tab to the few hundred
      // milliseconds between this answer and the signature. Only cancel needs
      // it: it is the one action that moves money before the server is asked.
      //
      // SKIPPED when a refund signature is already stashed: the money has
      // already moved, and the preflight would 409 CLAIMS_IN_FLIGHT on any
      // live claim — blocking the signature-carrying POST, the only thing
      // that can record the refund (the server accepts it whatever the claim
      // state). The preflight only matters before a FRESH refund is signed.
      let refundStashed = false;
      if (kind === "cancel") {
        try {
          refundStashed = !!window.localStorage.getItem(`sigma:bagwork:cancel:${bounty.id}`);
        } catch {
          /* localStorage unavailable — no stash to resume */
        }
      }
      if (kind === "cancel" && !refundStashed) {
        const pre = await fetch(`/api/bagwork/bounties/${bounty.id}/cancel`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ preflight: true }),
        });
        if (!pre.ok) {
          const d = await pre.json().catch(() => ({}));
          throw new Error(
            d?.message ??
              "This bounty can't be cancelled right now — refresh and try again."
          );
        }
      }
      const body = await onChainStep(kind, bounty);
      const res = await fetch(`/api/bagwork/bounties/${bounty.id}/${kind}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      const data = await res.json().catch(() => ({}));
      // A resubmitted signature whose DB flip already landed (ALREADY_SETTLED)
      // is the success end-state, not a failure — the money moved and the row
      // is settled; clear the stash and refetch quietly.
      const alreadyDone = !res.ok && data.error === "ALREADY_SETTLED";
      // A stashed signature the server proves FAILED on chain can never
      // settle — drop it so the next click signs fresh instead of resending
      // the same dead signature forever.
      if (!res.ok && data.error === "TX_FAILED" && (kind === "redeem" || kind === "cancel")) {
        try {
          window.localStorage.removeItem(`sigma:bagwork:${kind}:${bounty.id}`);
        } catch {
          /* ignore */
        }
      }
      if (!res.ok && !alreadyDone) throw new Error(prettyErr(data));
      if (kind === "redeem" || kind === "cancel") {
        try {
          window.localStorage.removeItem(`sigma:bagwork:${kind}:${bounty.id}`);
        } catch {
          /* ignore */
        }
      }
      flashMsg(SUCCESS[kind] ?? "Done");
      await refetch();
    } catch (e) {
      flashMsg(e instanceof Error ? e.message : "Failed", "err");
    } finally {
      setBusyId(null);
      if (kind === "cancel") rescanCancelStashes();
    }
  }

  function onAction(kind: BountyActionKind, bounty: BountyVM) {
    if (bounty.demo) {
      flashMsg("Sample bounty — post a real one to try this.", "err");
      return;
    }
    if (kind === "review") {
      setReviewing(bounty);
      return;
    }
    if (kind === "fund") {
      setFundBounty(bounty);
      return;
    }
    if (kind === "abandon" || kind === "submit") {
      setAction({ mode: kind, bounty });
      return;
    }
    void doSimpleAction(kind, bounty);
  }

  async function confirmModal(payload: ActionModalPayload) {
    if (!action) return;
    const endpoint = action.mode; // "abandon" | "submit"
    const res = await fetch(`/api/bagwork/bounties/${action.bounty.id}/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(prettyErr(data)); // surfaced inside the modal
    flashMsg(action.mode === "abandon" ? "Bounty reopened" : "Submitted for review");
    setAction(null);
    await refetch();
  }

  const source = tab === "available" ? available : mine;
  const filtered = useMemo(() => {
    // BOTH queries, ANDed: the board's own field and the host header's.
    // Either may be empty; a bounty must satisfy whichever are not.
    const queries = [search, externalSearch]
      .map((q) => q.trim().toLowerCase())
      .filter(Boolean);
    return source.filter((b) => {
      if (currency !== "all" && b.reward.currency !== currency) return false;
      if (queries.length) {
        const hay =
          `${b.title} ${b.description} ${b.poster.username}`.toLowerCase();
        if (!queries.every((q) => hay.includes(q))) return false;
      }
      return true;
    });
  }, [source, currency, search, externalSearch]);

  const openCount = available.filter((b) => b.status === "OPEN").length;
  const paidCount = earners.reduce((s, e) => s + e.completed, 0);
  const stats = useMemo(() => {
    // Multi-winner: "in progress" counts WORKERS (live + submitted claims)
    // across the board, not bounty rows.
    const inProgress = available.reduce((s, b) => s + b.activeClaims + b.submittedClaims, 0);
    const openUsd = available
      .filter((b) => b.status === "OPEN")
      .reduce((s, b) => s + (b.reward.usd ?? 0), 0);
    return { live: openCount, inProgress, openUsd, paid: paidCount };
  }, [available, openCount, paidCount]);

  const heroStats: HeroStat[] = [
    { label: "Live", value: stats.live.toLocaleString("en-US") },
    { label: "Unclaimed pool", value: stats.openUsd > 0 ? formatUsd(stats.openUsd) : "—", money: true },
    { label: "In progress", value: stats.inProgress.toLocaleString("en-US") },
    { label: "Paid out", value: stats.paid.toLocaleString("en-US") },
  ];

  return (
    /* `contents` makes this wrapper vanish from layout entirely so the hero,
       toolbar and grid become direct children of the host's column — the
       DashboardView idiom (DashboardView.tsx), not a second one. */
    <div className={embedded ? "contents" : "mx-auto w-full max-w-[1180px] pb-12"}>
      <BagWorkHero stats={heroStats} />

      {/* Toolbar */}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Bounty view" className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
          <SegTab active={tab === "available"} onClick={() => setTab("available")} label="Available bounties" count={available.length} />
          <SegTab active={tab === "mine"} onClick={() => setTab("mine")} label="My bounties" count={mine.length} />
        </div>

        <div role="group" aria-label="Filter by currency" className="inline-flex items-center gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
          <Chip active={currency === "all"} onClick={() => setCurrency("all")} label="All" />
          <Chip active={currency === "SOL"} onClick={() => setCurrency("SOL")} label="◎ SOL" />
          <Chip active={currency === "USDC"} onClick={() => setCurrency("USDC")} label="$ USDC" />
          <Chip active={currency === "TOKEN"} onClick={() => setCurrency("TOKEN")} label="◆ Coins" />
        </div>

        <div className="ml-auto flex items-center gap-3">
          <div className="flex h-11 w-56 items-center gap-2 rounded-2xl border border-ink-700 bg-ink-800 px-3.5 transition-colors focus-within:border-white/25 sm:w-80 lg:w-96">
            <Search size={15} className="shrink-0 text-ink-500" aria-hidden />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bounties…"
              aria-label="Search bounties"
              className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-ink-500 focus:outline-none"
            />
            {search ? (
              <button type="button" onClick={() => setSearch("")} aria-label="Clear search" className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white">
                <X size={13} />
              </button>
            ) : null}
          </div>

          {eligibility.ok ? (
            <button
              type="button"
              onClick={openPost}
              className="inline-flex h-11 items-center gap-1.5 rounded-2xl bg-green-500 px-4 text-sm font-extrabold uppercase tracking-wide text-black transition-all duration-150 ease-out will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Plus size={16} strokeWidth={2.6} /> Create bounty
            </button>
          ) : (
            <Link
              href="/renew?kind=matrix"
              className="inline-flex h-11 items-center gap-1.5 rounded-2xl bg-ink-800 px-4 text-sm font-extrabold uppercase tracking-wide text-ink-300 ring-1 ring-inset ring-white/5 transition-all duration-150 ease-out hover:-translate-y-px hover:bg-ink-700 hover:text-white"
            >
              <Lock size={14} /> Create bounty
            </Link>
          )}
        </div>
      </div>

      {/* ⚠️ THE RIGHT RAIL MOVES INTO THE COLUMN WHEN EMBEDDED — it is not
          dropped. The founder asked to move the ENTIRE page into the
          marketplace, and the rail is a third of it: Post access, Highest
          value · Open, Recent payouts, Top earners. What cannot come along
          is the AppShell RIGHT-RAIL SLOT, because that slot is a SIBLING of
          the 544px dock column and would put nav + board + dock + a 432px
          rail on one flex row (and its h-screen wrapper overflows this
          fixed-pane row by the shell bar's height).

          So on its own page the rail still registers into the shell slot;
          embedded, it renders here as a second grid track at xl+. Below xl
          it drops, exactly as the shell slot did. */}
      <div
        className={cn(
          "mt-5",
          embedded && "xl:grid xl:grid-cols-[minmax(0,1fr)_380px] xl:gap-5"
        )}
      >
        <div className="min-w-0">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-16 text-center">
            <EmptyMark className="mb-6 lg:hidden" />
            <p className="text-sm font-bold text-white">
              {tab === "mine" ? "You haven't posted or claimed anything yet" : "No bounties match your filters"}
            </p>
            <p className="mt-1 text-[13px] text-ink-400">
              {tab === "mine"
                ? "Claim one from the board, or post the first bounty."
                : "Try a different currency, clear your search, or check back soon."}
            </p>
          </div>
        ) : (
          <div className="grid gap-x-4 gap-y-6 [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]">
            {filtered.map((b) => (
              <BountyCard
                key={b.id}
                bounty={b}
                busy={busyId === b.id}
                cancelPending={cancelStashed.has(b.id)}
                onAction={onAction}
              />
            ))}
          </div>
        )}
        </div>
        {embedded ? (
          <aside className="hidden min-w-0 xl:block">
            <BagWorkRightRail
              earners={earners}
              highestOpen={highestOpen}
              recentPayouts={recentPayouts}
              eligibility={eligibility}
            />
          </aside>
        ) : null}
      </div>

      {/* Flash toast */}
      {flash ? (
        <div className="fixed left-1/2 top-4 z-[90] -translate-x-1/2">
          <div
            className={cn(
              "rounded-full px-4 py-2 text-[13px] font-bold shadow-[0_12px_30px_-8px_rgba(0,0,0,0.8)] ring-1 ring-inset backdrop-blur-md",
              flash.kind === "ok"
                ? "bg-green-500/15 text-green-200 ring-green-400/40"
                : "bg-rose-500/15 text-rose-200 ring-rose-400/40"
            )}
          >
            {flash.msg}
          </div>
        </div>
      ) : null}

      {/* Modals */}
      {postOpen ? (
        <PostBountyModal onClose={() => setPostOpen(false)} onCreated={() => void refetch()} />
      ) : null}
      {fundBounty ? (
        <PostBountyModal
          fundBounty={fundBounty}
          onClose={() => setFundBounty(null)}
          onCreated={() => void refetch()}
        />
      ) : null}
      {reviewing ? (
        <SubmissionsModal
          bounty={reviewing}
          onClose={() => setReviewing(null)}
          onChanged={() => void refetch()}
        />
      ) : null}
      {action ? (
        <BountyActionModal
          mode={action.mode}
          bounty={action.bounty}
          onClose={() => setAction(null)}
          onConfirm={confirmModal}
        />
      ) : null}
    </div>
  );
}

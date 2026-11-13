"use client";

// Bag Work — the poster's review queue (multi-winner). Lists a bounty's live
// claims with submissions first; each SUBMITTED entry can be approved
// individually until the winner slots run out, or DECLINED (two-tap) — a
// submission nobody reviews never expires and would block cancel forever.
// Standard Sigma modal shell.

import { useCallback, useEffect, useState } from "react";
import { X, ArrowUpRight, Check, Loader2, Trophy, Ban } from "lucide-react";
import { PublicKey } from "@solana/web3.js";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import { ixApproveClaim, sendBountyTx } from "@/lib/bagwork/escrow";
import type { BountyVM, BountyClaimStatus } from "@/lib/bagwork/types";

interface ClaimRow {
  id: string;
  status: BountyClaimStatus;
  claimedAt: string;
  expiresAt: string;
  submittedAt: string | null;
  submissionUrl: string | null;
  submissionNote: string | null;
  claimer: { id: string; username: string; displayName: string | null; avatarUrl: string | null };
  /** The wallet the on-chain ClaimTicket gets pinned to (embedded → legacy). */
  claimerWallet: string | null;
}

function readWindowSigner(): { address: string } | null {
  return (globalThis as { __sigmaWalletSigner__?: { address: string } | null }).__sigmaWalletSigner__ ?? null;
}

const STATUS_CHIP: Record<string, string> = {
  SUBMITTED: "text-blue-200 bg-blue-500/15 ring-blue-400/40",
  APPROVED: "text-green-300 bg-green-500/15 ring-green-400/40",
  REDEEMED: "text-green-200 bg-green-500/20 ring-green-400/50",
  ACTIVE: "text-amber-300 bg-amber-500/15 ring-amber-400/40",
};

const STATUS_LABEL: Record<string, string> = {
  SUBMITTED: "Submitted",
  APPROVED: "Approved",
  REDEEMED: "Paid",
  ACTIVE: "Working",
};

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function SubmissionsModal({
  bounty,
  onClose,
  onChanged,
}: {
  bounty: BountyVM;
  onClose: () => void;
  /** Called after any approval so the board can refetch. */
  onChanged: () => void;
}) {
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [winners, setWinners] = useState(bounty.winners);
  const [approvedCount, setApprovedCount] = useState(bounty.winnersApproved);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // True when this bounty's funds really sit in the on-chain escrow — the
  // Approve click then signs approve_claim (poster) BEFORE the DB mirror.
  const [onChainEscrow, setOnChainEscrow] = useState(false);
  const [signing, setSigning] = useState(false);
  // Two-tap decline: first tap arms this row, second tap declines.
  const [armedDeclineId, setArmedDeclineId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/bagwork/bounties/${bounty.id}/claims`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't load submissions.");
      setClaims(data.claims ?? []);
      setWinners(data.winners ?? bounty.winners);
      setApprovedCount(data.winnersApproved ?? 0);
      setOnChainEscrow(!!data.onChainEscrow);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load submissions.");
    } finally {
      setLoading(false);
    }
  }, [bounty.id, bounty.winners]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const slotsLeft = Math.max(0, winners - approvedCount);

  async function approve(claimId: string) {
    if (busyId) return;
    setBusyId(claimId);
    setError(null);
    try {
      // ── On-chain approval first (poster signs approve_claim) ──
      // The ClaimTicket this mints is what makes the worker's later redeem
      // payable; the server refuses to mirror APPROVED without it. Signing
      // twice is harmless: the second tx fails on the existing ticket PDA
      // and we fall through to the DB mirror.
      if (onChainEscrow && !bounty.demo) {
        const row = claims.find((c) => c.id === claimId);
        const signer = readWindowSigner();
        if (!signer) throw new Error("Connect your wallet to sign the approval.");
        if (!row?.claimerWallet) {
          throw new Error("This winner hasn't connected a wallet yet — they need one to receive the payout.");
        }
        setSigning(true);
        try {
          const ix = ixApproveClaim({
            approver: new PublicKey(signer.address),
            bountyId: bounty.id,
            claimer: new PublicKey(row.claimerWallet),
          });
          await sendBountyTx([ix], signer.address);
        } catch (txErr) {
          // A ticket that already exists (retry after a failed DB mirror) is
          // fine — the server verifies chain state, not this signature.
          const msg = txErr instanceof Error ? txErr.message : String(txErr);
          if (!/already in use|custom program error: 0x0\b|"Custom":0\b/i.test(msg)) throw txErr;
        } finally {
          setSigning(false);
        }
      }

      const res = await fetch(`/api/bagwork/bounties/${bounty.id}/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ claimId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          ({
            SLOTS_FULL: "All winner slots are taken.",
            NOT_OPEN: "This bounty is closed.",
            NOT_POSTER: "Only the poster can approve.",
            CLAIM_NOT_FOUND: "That claim no longer exists.",
            NOT_SUBMITTED: "That submission was withdrawn or already handled.",
            CLAIM_RACE: "That submission changed underneath you — refresh.",
            RATE_LIMITED: "Slow down a moment, then try again.",
            INVALID_BODY: "That approval didn't validate — refresh and retry.",
            TICKET_NOT_ONCHAIN: "The on-chain approval hasn't landed yet — try again in a moment.",
            CLAIMER_NO_WALLET: "This winner has no wallet to receive the payout.",
            ESCROW_NOT_DEPLOYED: "Escrow program unavailable — approval can't settle right now.",
          } as Record<string, string>)[data.error as string] ?? data.message ?? data.error ?? "Approve failed."
        );
      }
      onChanged();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Approve failed.");
    } finally {
      setSigning(false);
      setBusyId(null);
    }
  }

  async function decline(claimId: string) {
    if (busyId) return;
    if (armedDeclineId !== claimId) {
      setArmedDeclineId(claimId);
      return;
    }
    setArmedDeclineId(null);
    setBusyId(claimId);
    setError(null);
    try {
      const res = await fetch(`/api/bagwork/bounties/${bounty.id}/decline`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ claimId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          ({
            NOT_OPEN: "This bounty is closed.",
            NOT_POSTER: "Only the poster can decline.",
            CLAIM_NOT_FOUND: "That claim no longer exists.",
            NOT_SUBMITTED: "That submission was withdrawn or already handled.",
            APPROVED_ONCHAIN: "You already approved this worker on chain — tap Approve to finish.",
            RATE_LIMITED: "Slow down a moment, then try again.",
          } as Record<string, string>)[data.error as string] ?? data.message ?? data.error ?? "Decline failed."
        );
      }
      onChanged();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Decline failed.");
    } finally {
      setBusyId(null);
    }
  }

  const submitted = claims.filter((c) => c.status === "SUBMITTED");
  const others = claims.filter((c) => c.status !== "SUBMITTED");

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center px-4 py-6">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative flex max-h-[86vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-ink-700 px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-base font-bold text-white">Review submissions</h3>
            <p className="truncate text-[12px] text-ink-500">{bounty.title}</p>
          </div>
          <span
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-green-400/10 px-2 py-1 font-mono text-[11px] font-extrabold tabular-nums text-green-300 ring-1 ring-inset ring-green-400/30"
            title="Winner slots awarded"
          >
            <Trophy size={12} />
            {approvedCount}/{winners} won
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-400 transition hover:bg-ink-700 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-ink-500">
              <Loader2 size={16} className="animate-spin" /> Loading submissions…
            </div>
          ) : claims.length === 0 ? (
            <p className="px-6 py-12 text-center text-[13px] text-ink-500">
              No one has claimed this bounty yet.
            </p>
          ) : (
            <div className="divide-y divide-ink-700/50">
              {[...submitted, ...others].map((c) => (
                <div key={c.id} className="flex items-start gap-3 px-5 py-3.5 transition-colors hover:bg-white/[0.02]">
                  <Avatar src={c.claimer.avatarUrl} alt={c.claimer.username} size={34} className="mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 truncate text-[13px] font-bold text-white">@{c.claimer.username}</span>
                      <span
                        className={cn(
                          "shrink-0 rounded-md px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide ring-1 ring-inset",
                          STATUS_CHIP[c.status] ?? "text-ink-400 bg-ink-700 ring-white/5"
                        )}
                      >
                        {STATUS_LABEL[c.status] ?? c.status}
                      </span>
                      <span className="ml-auto shrink-0 text-[10.5px] text-ink-500">
                        {c.submittedAt ? `submitted ${timeAgo(c.submittedAt)}` : `claimed ${timeAgo(c.claimedAt)}`}
                      </span>
                    </div>
                    {c.submissionNote ? (
                      <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-ink-400">{c.submissionNote}</p>
                    ) : null}
                    <div className="mt-1.5 flex items-center gap-2">
                      {c.submissionUrl ? (
                        <a
                          href={c.submissionUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex h-7 items-center gap-1 rounded-lg bg-ink-800 px-2.5 text-[11.5px] font-bold text-ink-300 ring-1 ring-inset ring-white/5 transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-ink-700 hover:text-white"
                          title="Open the submitted proof"
                        >
                          View proof <ArrowUpRight size={12} />
                        </a>
                      ) : null}
                      {c.status === "SUBMITTED" ? (
                        <button
                          type="button"
                          disabled={busyId !== null || slotsLeft === 0}
                          onClick={() => approve(c.id)}
                          title={slotsLeft === 0 ? "All winner slots are taken" : "Award this submission a winner slot"}
                          className="inline-flex h-7 items-center gap-1 rounded-lg bg-green-500 px-2.5 text-[11.5px] font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
                        >
                          {busyId === c.id ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} strokeWidth={3} />}
                          {busyId === c.id && signing ? "Signing…" : "Approve"}
                        </button>
                      ) : null}
                      {c.status === "SUBMITTED" ? (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => decline(c.id)}
                          onBlur={() => setArmedDeclineId((cur) => (cur === c.id ? null : cur))}
                          title="Turn this submission down — the worker can't re-claim this bounty"
                          className={cn(
                            "inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11.5px] font-bold ring-1 ring-inset transition-all duration-150 will-change-transform hover:-translate-y-px active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none",
                            armedDeclineId === c.id
                              ? "bg-rose-500 text-white ring-rose-400/40 hover:bg-rose-400"
                              : "bg-ink-800 text-ink-300 ring-white/5 hover:bg-ink-700 hover:text-white"
                          )}
                        >
                          <Ban size={12} strokeWidth={2.6} />
                          {armedDeclineId === c.id ? "Confirm decline" : "Decline"}
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-ink-700 px-5 py-3.5">
          <p className="text-[11px] text-ink-500">
            {slotsLeft > 0
              ? `${slotsLeft} winner slot${slotsLeft === 1 ? "" : "s"} left — each winner redeems an equal share.`
              : "All slots awarded — winners can redeem their shares."}
          </p>
          {error ? <p className="shrink-0 text-[11.5px] font-semibold text-rose-300">{error}</p> : null}
        </div>
      </div>
    </div>
  );
}

"use client";

// Bag Work — CREATE BOUNTY, three beats on the Sigma ink/green system.
//
//   Step 1 · Details — title, description, cover image, deliverables,
//                      content guardrails.
//   Step 2 · Reward  — token (SOL / USDC / platform coin), pool with live
//                      USD mirror + client-side minimums, WINNERS stepper
//                      with equal-split preview, per-claim work window, and
//                      the NEW escrow deadline (30/60/90d → plain-English
//                      absolute date; must outlast the work window).
//   Step 3 · Fund    — the money moment, modeled on WithdrawModal's ceremony:
//                      receipt card (pool / per-winner / window / refund
//                      date / wallet + balance), the confirmations, and a CTA
//                      that names the money ("Escrow 3.5 SOL & post") walking
//                      explicit states: creating → approve in wallet →
//                      confirming on-chain → live.
//
// Failure architecture (the part that matters):
//   • The DB row is created ON ENTERING step 3 (snapshot-compared — going
//     back and editing deletes the stale draft row and creates a fresh one),
//     so step 3 always owns a stable bountyId and a retry can NEVER mint a
//     duplicate bounty.
//   • Wallet rejection keeps you on step 3 with "Retry funding" against the
//     SAME bounty.
//   • A deposit that LANDS but fails to confirm persists its signature
//     (state + localStorage) and retries /escrow/confirm only — never a
//     second deposit. Reopening via "Fund now" auto-resumes that confirm.
//   • fundBounty prop = "Fund now" mode: skips authoring, fetches the deal
//     from GET /bounties/[id]/escrow, opens directly on step 3.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PublicKey, Connection } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  X,
  Loader2,
  CheckCircle2,
  Info,
  Plus,
  Minus,
  Trash2,
  ArrowRight,
  ArrowLeft,
  Trophy,
  Clock,
  CalendarClock,
  ExternalLink,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ixCreateBounty,
  sendBountyTx,
  BagworkEscrowUnconfirmedError,
} from "@/lib/bagwork/escrow";
import { SOL_OPTION } from "@/lib/bagwork/reward";
import { CONFIRM_LEGAL, CONFIRM_SPEC } from "@/lib/bagwork/guidelines";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { SOLANA_RPC_URL, EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import type { BountyVM, RewardTokenOption } from "@/lib/bagwork/types";
import { ImageDropzone } from "./ImageDropzone";
import { RewardTokenPicker } from "./RewardTokenPicker";
import { BountyGuidelines } from "./BountyGuidelines";

const WINDOWS = [
  { label: "6h", h: 6 },
  { label: "24h", h: 24 },
  { label: "3d", h: 72 },
  { label: "7d", h: 168 },
  { label: "14d", h: 336 },
  { label: "30d", h: 720 },
];

const DEADLINES = [30, 60, 90] as const;
type RefundDays = (typeof DEADLINES)[number];

// Client mirror of the server's MIN_AMOUNT (bounties/route.ts) so posters
// learn the floor while typing, not via a round-trip error.
const MIN_AMOUNT: Record<string, number> = { SOL: 0.01, USDC: 1, TOKEN: 0 };

const FIELD =
  "h-11 w-full rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-sm text-white placeholder:text-ink-500 transition-colors focus:border-green-400/50 focus:outline-none";
const LABEL = "mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-400";

function readWindowSigner(): { address: string } | null {
  return (globalThis as { __sigmaWalletSigner__?: { address: string } | null }).__sigmaWalletSigner__ ?? null;
}

function shortSig(sig: string) {
  return `${sig.slice(0, 8)}…${sig.slice(-8)}`;
}
function shortAddr(a: string) {
  return `${a.slice(0, 4)}…${a.slice(-4)}`;
}
function deadlineDate(days: number) {
  return new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
const lsKey = (bountyId: string) => `sigma:bagwork:deposit:${bountyId}`;

/* ── Step 3 pipeline states ── */
type Phase = "creating" | "review" | "signing" | "confirming" | "failed" | "done";
type FailStage = "create" | "sign" | "confirm";

function Stepper({ step }: { step: 1 | 2 | 3 }) {
  return (
    <div className="inline-flex items-center gap-1 rounded-full border border-ink-700 bg-ink-900 p-1">
      {[
        { n: 1 as const, label: "Details" },
        { n: 2 as const, label: "Reward" },
        { n: 3 as const, label: "Fund" },
      ].map((s) => (
        <span
          key={s.n}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-extrabold uppercase tracking-wide transition",
            step === s.n ? "bg-green-500/15 text-green-300 ring-1 ring-inset ring-green-400/40" : "text-ink-500"
          )}
        >
          <span
            className={cn(
              "grid h-4 w-4 place-items-center rounded-full text-[9px]",
              step === s.n ? "bg-green-500 text-black" : "bg-ink-700 text-ink-300"
            )}
          >
            {s.n}
          </span>
          {s.label}
        </span>
      ))}
    </div>
  );
}

export function PostBountyModal({
  onClose,
  onCreated,
  fundBounty = null,
}: {
  onClose: () => void;
  onCreated: () => void;
  /** "Fund now" mode: an existing UNFUNDED bounty — opens directly at step 3. */
  fundBounty?: BountyVM | null;
}) {
  const fundMode = !!fundBounty;
  const [step, setStep] = useState<1 | 2 | 3>(fundMode ? 3 : 1);

  // Step 1 — the work
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [graphicUrl, setGraphicUrl] = useState<string | null>(null);
  const [deliverables, setDeliverables] = useState<string[]>([]);
  const [draft, setDraft] = useState("");

  // Step 2 — reward + timing
  const [token, setToken] = useState<RewardTokenOption>(SOL_OPTION);
  const [amount, setAmount] = useState("");
  const [winners, setWinners] = useState(1);
  const [windowHours, setWindowHours] = useState(72);
  const [refundDays, setRefundDays] = useState<RefundDays>(90);

  // Step 3 — the funding pipeline
  const [phase, setPhase] = useState<Phase>(fundMode ? "creating" : "review");
  const [failStage, setFailStage] = useState<FailStage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bountyId, setBountyId] = useState<string | null>(fundBounty?.id ?? null);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [escrowParams, setEscrowParams] = useState<{
    needsDeposit: boolean;
    rewardRaw: string;
    mint: string | null;
    winners: number;
    refundAfter: number;
  } | null>(null);
  const [sentSig, setSentSig] = useState<string | null>(null);
  const [doneSig, setDoneSig] = useState<string | null>(null);
  const [funded, setFunded] = useState(false);
  const [confirmLegal, setConfirmLegal] = useState(fundMode);
  const [confirmSpec, setConfirmSpec] = useState(fundMode);
  const [balance, setBalance] = useState<number | null>(null);
  // Fund-mode display (create mode reads the form state instead).
  const [fundDisplay, setFundDisplay] = useState<{
    title: string;
    amount: number;
    symbol: string;
    usd: number | null;
    winners: number;
    claimWindowHours: number;
    refundDays: number;
  } | null>(null);

  const { price: solUsd } = useSolUsd();
  const busy = phase === "creating" || phase === "signing" || phase === "confirming";
  const createdRef = useRef(false); // fire onCreated() at most once

  /* ── GUARDED CLOSE ──────────────────────────────────────────────────────
     Everything authored in step 1 and step 2 lives ONLY in this component's
     state, and BagWorkPageLayout renders the modal conditionally — closing
     unmounts it and the whole draft goes with it. One stray click on the dim
     backdrop used to be enough. Every close gesture now runs through
     attemptClose(): unchanged (immediate) for an untouched or already-posted
     form, a discard-or-keep sheet the moment there is authored work.
     `busy` still hard-blocks closing mid-transaction, as before. */
  const [confirmClose, setConfirmClose] = useState(false);
  const isDirty =
    !fundMode && // fund mode authors nothing — it funds an existing bounty
    phase !== "done" && // already created; there is nothing left to lose
    (title.trim() !== "" ||
      description.trim() !== "" ||
      draft.trim() !== "" ||
      deliverables.length > 0 ||
      !!graphicUrl ||
      amount.trim() !== "");

  function attemptClose() {
    if (busy) return;
    if (isDirty) {
      setConfirmClose(true);
      return;
    }
    onClose();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy) return;
      // Escape backs out of the sheet first, then guards the form.
      if (confirmClose) {
        setConfirmClose(false);
        return;
      }
      if (isDirty) {
        setConfirmClose(true);
        return;
      }
      onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, busy, confirmClose, isDirty]);

  /* ── derived form values ── */
  // USD-first (founder 2026-08-23): SOL bounties are FUNDED in dollars —
  // the typed figure converts to the escrowed SOL at the live rate (post
  // blocked while it's down). USDC is 1:1; meme-coin rewards stay token
  // quantities (the count IS the reward).
  const typedNum = Number(amount);
  const amountNum =
    token.currency === "SOL"
      ? solUsd != null && solUsd > 0
        ? typedNum / solUsd
        : NaN
      : typedNum;
  const minAmount = MIN_AMOUNT[token.currency] ?? 0;
  const amountValid = Number.isFinite(amountNum) && amountNum > 0 && amountNum >= minAmount;
  const windowFitsDeadline = windowHours < refundDays * 24;
  const step1Valid = title.trim().length >= 3 && description.trim().length >= 1 && deliverables.length >= 1;
  const step2Valid = amountValid && windowFitsDeadline;

  const usdEstimate = useMemo(() => {
    if (!amountValid) return null;
    if (token.currency === "USDC") return amountNum;
    if (token.currency === "SOL" && solUsd) return amountNum * solUsd;
    return null;
  }, [amountValid, amountNum, token.currency, solUsd]);

  const perWinner = useMemo(() => {
    if (!amountValid || winners < 1) return null;
    return (amountNum / winners).toLocaleString("en-US", {
      maximumFractionDigits: token.decimals >= 6 ? 4 : 2,
    });
  }, [amountValid, amountNum, winners, token.decimals]);

  /* ── receipt values (create mode = form, fund mode = fetched) ── */
  const receipt = useMemo(() => {
    if (fundMode) {
      if (!fundDisplay) return null;
      return {
        title: fundDisplay.title,
        amount: fundDisplay.amount,
        symbol: fundDisplay.symbol,
        usd: fundDisplay.usd,
        winners: fundDisplay.winners,
        windowLabel: WINDOWS.find((w) => w.h === fundDisplay.claimWindowHours)?.label ?? `${fundDisplay.claimWindowHours}h`,
        refundDays: fundDisplay.refundDays,
      };
    }
    return {
      title: title.trim(),
      amount: amountNum,
      symbol: token.symbol,
      usd: usdEstimate,
      winners,
      windowLabel: WINDOWS.find((w) => w.h === windowHours)?.label ?? `${windowHours}h`,
      refundDays,
    };
  }, [fundMode, fundDisplay, title, amountNum, token.symbol, usdEstimate, winners, windowHours, refundDays]);

  const amountLabel = receipt
    ? receipt.symbol === "SOL" && solUsd != null
      ? `$${(receipt.amount * solUsd).toLocaleString("en-US", { maximumFractionDigits: 2 })} (in SOL)`
      : receipt.symbol === "SOL"
        ? "the escrowed reward"
        : `${receipt.amount.toLocaleString("en-US", { maximumFractionDigits: 4 })} ${receipt.symbol}`
    : "";

  /* ── deliverables editor ── */
  function addDeliverable() {
    const v = draft.trim();
    if (!v || deliverables.length >= 10) return;
    setDeliverables((d) => [...d, v.slice(0, 100)]);
    setDraft("");
  }

  function bumpWinners(delta: number) {
    setWinners((w) => Math.max(1, Math.min(50, w + delta)));
  }

  /* ── step 3 pipeline ─────────────────────────────────────────────────── */

  function fail(stage: FailStage, message: string) {
    setFailStage(stage);
    setError(message);
    setPhase("failed");
  }

  const finish = useCallback(
    (isFunded: boolean, signature: string | null) => {
      setFunded(isFunded);
      setDoneSig(signature);
      setPhase("done");
      if (!createdRef.current) {
        createdRef.current = true;
        onCreated();
      }
    },
    [onCreated]
  );

  /** Confirm a landed deposit with the server (idempotent; retry-safe). */
  const confirmDeposit = useCallback(
    async (id: string, signature: string) => {
      setPhase("confirming");
      try {
        const res = await fetch("/api/bagwork/escrow/confirm", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bountyId: id, signature }),
        });
        const data = await res.json().catch(() => ({}) as Record<string, never>);
        if (!res.ok) {
          throw new Error(data.message ?? data.error ?? "Deposit confirmation failed.");
        }
        try {
          window.localStorage.removeItem(lsKey(id));
        } catch {
          /* ignore */
        }
        finish(true, signature);
      } catch (e) {
        fail(
          "confirm",
          `${e instanceof Error ? e.message : "Confirmation failed."} Your deposit is on-chain — retrying confirmation is safe and will never charge you twice.`
        );
      }
    },
    [finish]
  );

  /** Sign + send the deposit for the current bountyId. */
  const fund = useCallback(async () => {
    if (!bountyId || !escrowParams) return;
    if (!escrowParams.needsDeposit) {
      // DEMO_MODE / unconfigured cluster: no on-chain leg exists.
      finish(false, null);
      return;
    }
    // A deposit already landed → only the confirm may be retried.
    if (sentSig) {
      void confirmDeposit(bountyId, sentSig);
      return;
    }
    const signer = readWindowSigner();
    if (!signer) {
      fail("sign", "Connect your wallet to fund the escrow.");
      return;
    }
    setPhase("signing");
    setError(null);
    try {
      const poster = new PublicKey(signer.address);
      const mint = escrowParams.mint ? new PublicKey(escrowParams.mint) : null;
      const ix = ixCreateBounty({
        poster,
        bountyId,
        amountRaw: BigInt(escrowParams.rewardRaw),
        winners: escrowParams.winners,
        refundAfter: escrowParams.refundAfter,
        mint,
        posterToken: mint ? getAssociatedTokenAddressSync(mint, poster) : undefined,
      });
      const signature = await sendBountyTx([ix], signer.address);
      setSentSig(signature);
      try {
        window.localStorage.setItem(lsKey(bountyId), signature);
      } catch {
        /* ignore */
      }
      await confirmDeposit(bountyId, signature);
    } catch (e) {
      // Broadcast landed but confirmation didn't complete. The deposit may
      // ALREADY be on-chain, so persist the signature and hand it to the
      // server verifier instead of letting the user re-sign a second one.
      if (e instanceof BagworkEscrowUnconfirmedError) {
        setSentSig(e.signature);
        try {
          window.localStorage.setItem(lsKey(bountyId), e.signature);
        } catch {
          /* ignore */
        }
        try {
          await confirmDeposit(bountyId, e.signature);
          return;
        } catch {
          fail(
            "sign",
            "Your deposit was sent but we couldn't confirm it yet. Don't re-fund — reopen this bounty in a moment and we'll pick it up from the saved signature."
          );
          return;
        }
      }
      const msg = e instanceof Error ? e.message : "Transaction failed.";
      if (/reject|cancel|denied|declined/i.test(msg)) {
        fail("sign", "You cancelled in your wallet — nothing moved. Your bounty is saved unlisted; fund it whenever you're ready.");
      } else {
        fail("sign", msg);
      }
    }
  }, [bountyId, escrowParams, sentSig, confirmDeposit, finish]);

  /** Entering step 3 (create mode): ensure the DB row exists for THIS exact
   *  payload. Same payload → reuse the row; edited payload → delete the
   *  stale draft and create a fresh one. Never duplicates. */
  const ensureRow = useCallback(async () => {
    const payload = {
      title: title.trim(),
      description: description.trim(),
      deliverables,
      graphicUrl: graphicUrl ?? undefined,
      winners,
      claimWindowHours: windowHours,
      refundDays,
      featuredMint: token.currency === "TOKEN" ? token.mint ?? undefined : undefined,
      reward: {
        currency: token.currency,
        mint: token.mint,
        symbol: token.symbol,
        decimals: token.decimals,
        amount: amountNum,
      },
      confirmLegal: true,
      confirmSpec: true,
    };
    const snap = JSON.stringify(payload);
    if (bountyId && snap === snapshot) {
      setPhase("review");
      return;
    }
    setPhase("creating");
    setError(null);
    try {
      if (bountyId) {
        // Stale unfunded draft from a previous visit to step 3 — discard it.
        await fetch(`/api/bagwork/bounties/${bountyId}`, { method: "DELETE" }).catch(() => {
          // Best-effort: the stale draft is unfunded, so it never reaches
          // the public board (its poster still sees it among their own), and
          // the create below reports its own failure.
        });
        setBountyId(null);
      }
      const res = await fetch("/api/bagwork/bounties", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}) as Record<string, never>);
      if (!res.ok) {
        throw new Error(
          data.error === "DB_NOT_READY"
            ? "The bounty board isn't provisioned yet. Nothing was posted."
            : (data.message ?? data.error ?? "Could not save the bounty.")
        );
      }
      setBountyId(data.bountyId);
      setSnapshot(snap);
      setEscrowParams({
        needsDeposit: !!data.escrow?.needsDeposit,
        rewardRaw: String(data.escrow?.rewardRaw ?? "0"),
        mint: data.escrow?.mint ?? null,
        winners: Number(data.escrow?.winners ?? winners),
        refundAfter: Number(data.escrow?.refundAfter ?? 0),
      });
      // DEMO/unconfigured short-circuit: row may already be FUNDED.
      if (data.escrow?.escrowStatus === "FUNDED") {
        finish(true, null);
        return;
      }
      setPhase("review");
    } catch (e) {
      fail("create", e instanceof Error ? e.message : "Could not save the bounty.");
    }
  }, [title, description, deliverables, graphicUrl, winners, windowHours, refundDays, token, amountNum, bountyId, snapshot, finish]);

  /* Fund-now mode boot: fetch the deal, auto-resume a pending confirm. */
  useEffect(() => {
    if (!fundMode || !fundBounty) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/bagwork/bounties/${fundBounty.id}/escrow`, { cache: "no-store" });
        const data = await res.json().catch(() => ({}) as Record<string, never>);
        if (!alive) return;
        if (!res.ok) throw new Error(data.message ?? data.error ?? "Couldn't load this bounty's escrow.");
        if (data.alreadyFunded) {
          finish(true, null);
          return;
        }
        setFundDisplay(data.display);
        setEscrowParams({
          needsDeposit: !!data.escrow?.needsDeposit,
          rewardRaw: String(data.escrow?.rewardRaw ?? "0"),
          mint: data.escrow?.mint ?? null,
          winners: Number(data.escrow?.winners ?? 1),
          refundAfter: Number(data.escrow?.refundAfter ?? 0),
        });
        // A deposit from a previous session may already be on-chain.
        let pending: string | null = null;
        try {
          pending = window.localStorage.getItem(lsKey(fundBounty.id));
        } catch {
          /* ignore */
        }
        if (pending) {
          setSentSig(pending);
          void confirmDeposit(fundBounty.id, pending);
        } else {
          setPhase("review");
        }
      } catch (e) {
        if (alive) fail("create", e instanceof Error ? e.message : "Couldn't load this bounty.");
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fundMode, fundBounty?.id]);

  /* Wallet balance for the receipt (best-effort). */
  useEffect(() => {
    if (step !== 3 || phase === "done") return;
    const signer = readWindowSigner();
    if (!signer) return;
    let alive = true;
    (async () => {
      try {
        const conn = new Connection(SOLANA_RPC_URL, "confirmed");
        const owner = new PublicKey(signer.address);
        const mint = escrowParams?.mint ?? (fundMode ? null : token.mint);
        if (mint) {
          const ata = getAssociatedTokenAddressSync(new PublicKey(mint), owner);
          const bal = await conn.getTokenAccountBalance(ata).catch(() => null);
          if (alive) setBalance(bal?.value.uiAmount ?? 0);
        } else {
          const lamports = await conn.getBalance(owner);
          if (alive) setBalance(lamports / 1e9);
        }
      } catch {
        if (alive) setBalance(null);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, phase === "done", escrowParams?.mint]);

  function goToFund() {
    if (!step2Valid) return;
    setStep(3);
    void ensureRow();
  }

  function retry() {
    if (failStage === "create") {
      if (fundMode) window.location.reload();
      else void ensureRow();
    } else if (failStage === "confirm" && bountyId && sentSig) {
      void confirmDeposit(bountyId, sentSig);
    } else {
      void fund();
    }
  }

  const insufficient =
    balance != null && receipt != null && balance < receipt.amount + (escrowParams?.mint ? 0 : 0.01);
  const confirmsOk = confirmLegal && confirmSpec;
  // FAIL CLOSED (founder 2026-08-30). Fund mode (`fundBounty`) opens directly
  // at step 3, bypassing the step2Valid check that incidentally protected the
  // create path — so with the oracle down the CTA could read "Escrow the
  // escrowed reward & post" and still sign a real deposit.
  // Scoped to SOL: a USDC or meme-coin bounty is denominated in its own units
  // and needs no rate, and gating those would block a flow the oracle has no
  // bearing on.
  // Discriminate on receipt.symbol, NOT token.currency. In fund mode `token`
  // is never derived from the bounty — it is initialised to SOL_OPTION and
  // setToken is only wired to the step-2 picker, a step fund mode skips
  // entirely — so token.currency is invariantly "SOL" there and this gate,
  // whose comment claimed to be "scoped to SOL", actually applied to every
  // currency. A poster funding a USDC or meme-coin bounty with the oracle down
  // got a permanently disabled button for a rate that flow never needed.
  // receipt.symbol is the same source amountLabel already uses for exactly
  // this discrimination, and it is populated in both modes.
  const priceReady =
    receipt == null || receipt.symbol !== "SOL" || solUsd != null;
  const canFire =
    phase === "review" && confirmsOk && !!bountyId && !!escrowParams && priceReady;

  /* ── render ──────────────────────────────────────────────────────────── */

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center px-4 py-6">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={attemptClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-ink-700 px-5 py-4">
          <h3 className="text-base font-bold uppercase tracking-wide text-white">
            {fundMode ? "Fund bounty" : "Create bounty"}
          </h3>
          {phase !== "done" && !fundMode ? <Stepper step={step} /> : <span />}
          <button
            type="button"
            onClick={attemptClose}
            aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-ink-700 hover:text-white disabled:opacity-40"
          >
            <X size={16} />
          </button>
        </div>

        {phase === "done" ? (
          /* ── DONE — live (with receipt) or saved-unfunded ── */
          <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
            {funded ? <CheckCircle2 size={40} className="text-green-400" /> : <Info size={40} className="text-amber-300" />}
            <p className="text-[15px] font-bold text-white">{funded ? "Bounty is live" : "Bounty saved — not funded"}</p>
            <p className="max-w-sm text-[13px] leading-relaxed text-ink-400">
              {funded
                ? receipt && receipt.winners > 1
                  ? `${amountLabel} is escrowed on-chain. Each of the ${receipt.winners} winners redeems an equal share.`
                  : `${amountLabel} is escrowed on-chain. It pays out when you approve a winner.`
                : "It stays unlisted until the reward is funded. Use Fund now on your bounty card whenever you're ready."}
            </p>
            {doneSig ? (
              <a
                href={`https://explorer.solana.com/tx/${doneSig}${EXPLORER_CLUSTER_PARAM}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-10 w-full max-w-xs items-center justify-center gap-2 rounded-xl border border-ink-700 bg-ink-900/60 text-[13px] font-bold text-white transition hover:bg-ink-700"
              >
                <ExternalLink size={14} />
                <span className="font-mono text-[12px]">{shortSig(doneSig)}</span>
              </a>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="mt-1 inline-flex h-10 items-center rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97]"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            {/* Scrollable body */}
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {step === 1 ? (
                <div className="space-y-4">
                  <div className="flex items-start gap-2 rounded-xl bg-blue-500/[0.07] px-3 py-2.5 text-[11.5px] leading-snug text-blue-200 ring-1 ring-inset ring-blue-400/25">
                    <Info size={14} className="mt-0.5 shrink-0 text-blue-300" />
                    Sigma moderates every submission — your spec is the rulebook. Be specific and it pays out clean.
                  </div>

                  <div>
                    <label className={LABEL}>
                      Title <span className="ml-auto font-mono text-ink-500">{title.length}/80</span>
                    </label>
                    <input
                      autoFocus
                      value={title}
                      onChange={(e) => setTitle(e.target.value.slice(0, 80))}
                      placeholder="What needs to get done?"
                      className={FIELD}
                    />
                  </div>

                  <div>
                    <label className={LABEL}>Description</label>
                    <textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value.slice(0, 2000))}
                      placeholder="Describe the work, the tone, the deliverable, and what a winning submission looks like."
                      className="h-24 w-full resize-none rounded-xl border border-ink-700 bg-ink-900 px-3.5 py-3 text-sm text-white placeholder:text-ink-500 transition-colors focus:border-green-400/50 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className={LABEL}>
                      Cover image <span className="font-normal normal-case tracking-normal text-ink-500">optional · shown on your bounty&apos;s cue card</span>
                    </label>
                    <ImageDropzone value={graphicUrl} onChange={setGraphicUrl} />
                  </div>

                  <div>
                    <label className={LABEL}>
                      Deliverables <span className="ml-auto font-mono text-ink-500">{deliverables.length}/10</span>
                    </label>
                    <p className="mb-2 text-[11.5px] leading-snug text-ink-500">
                      Concrete, checkable requirements — every submission is judged against these.
                    </p>
                    <div className="space-y-1.5">
                      {deliverables.map((d, i) => (
                        <div key={i} className="flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-900/60 px-3 py-2">
                          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-green-400/12 font-mono text-[11px] font-bold text-green-300">
                            {i + 1}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-200">{d}</span>
                          <button
                            type="button"
                            onClick={() => setDeliverables((arr) => arr.filter((_, j) => j !== i))}
                            aria-label="Remove deliverable"
                            className="shrink-0 text-ink-500 transition hover:text-rose-300"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                    {deliverables.length < 10 ? (
                      <div className="mt-1.5 flex items-center gap-2">
                        <input
                          value={draft}
                          onChange={(e) => setDraft(e.target.value.slice(0, 100))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addDeliverable();
                            }
                          }}
                          placeholder="Add a deliverable"
                          className="h-10 min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-900 px-3 text-[13px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/50 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={addDeliverable}
                          disabled={!draft.trim()}
                          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-ink-800 px-3 text-[13px] font-bold text-ink-200 ring-1 ring-inset ring-white/5 transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-ink-700 disabled:opacity-50 disabled:pointer-events-none"
                        >
                          <Plus size={15} /> Add
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <BountyGuidelines />
                </div>
              ) : step === 2 ? (
                <div className="space-y-4">
                  {/* Reward token */}
                  <div>
                    <label className={LABEL}>Reward token</label>
                    <RewardTokenPicker value={token} onChange={setToken} />
                    <p className="mt-1.5 text-[11.5px] text-ink-500">
                      Pay in SOL, USDC, or any platform meme coin. You&apos;ll fund the pool in the next step.
                    </p>
                  </div>

                  {/* Total reward + live USD mirror + client-side minimum */}
                  <div>
                    <label className={LABEL}>
                      Total reward pool
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        placeholder={token.currency === "SOL" ? "500" : token.currency === "USDC" ? "500" : "2000000"}
                        className={cn(FIELD, "flex-1")}
                      />
                      <span className="inline-flex h-11 shrink-0 items-center rounded-xl border border-ink-700 bg-ink-800 px-3 font-mono text-[13px] font-bold text-white">
                        {token.currency === "SOL" ? "USD" : `$${token.symbol}`}
                      </span>
                    </div>
                    {amount && !amountValid && minAmount > 0 ? (
                      <p className="mt-1.5 text-[11.5px] font-semibold text-rose-300">
                        {token.currency === "SOL"
                          ? solUsd == null
                            ? "Live price unavailable — try again in a moment."
                            : `Minimum $${Math.max(1, Math.ceil(minAmount * solUsd))}.`
                          : `Minimum ${minAmount} ${token.symbol}.`}
                      </p>
                    ) : null}
                  </div>

                  {/* Winners — stepper + live equal-split preview */}
                  <div>
                    <label className={LABEL}>
                      <Trophy size={12} className="text-green-400" /> Winners
                    </label>
                    <div className="flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-900 p-3">
                      <div className="inline-flex items-center gap-1 rounded-xl border border-ink-700 bg-ink-850 p-1">
                        <button
                          type="button"
                          onClick={() => bumpWinners(-1)}
                          disabled={winners <= 1}
                          aria-label="Fewer winners"
                          className="grid h-8 w-8 place-items-center rounded-lg text-ink-300 transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-ink-700 hover:text-white active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
                        >
                          <Minus size={15} />
                        </button>
                        <span className="w-10 text-center font-mono text-[17px] font-extrabold tabular-nums text-white">{winners}</span>
                        <button
                          type="button"
                          onClick={() => bumpWinners(1)}
                          disabled={winners >= 50}
                          aria-label="More winners"
                          className="grid h-8 w-8 place-items-center rounded-lg text-ink-300 transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-ink-700 hover:text-white active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
                        >
                          <Plus size={15} />
                        </button>
                      </div>
                      <div className="min-w-0 flex-1">
                        {winners > 1 ? (
                          <>
                            <div className="font-mono text-[13px] font-extrabold text-green-300" style={{ textShadow: "0 0 8px rgba(74,222,128,0.35)" }}>
                              {perWinner
                                ? token.currency === "SOL"
                                  ? `≈ $${(typedNum / winners).toFixed(2)} each`
                                  : `≈ ${perWinner} ${token.symbol} each`
                                : "— each"}
                            </div>
                            <div className="text-[11px] leading-snug text-ink-500">
                              {winners} winners split the pool equally. Each approved submission redeems its share.
                            </div>
                          </>
                        ) : (
                          <div className="text-[11.5px] leading-snug text-ink-500">
                            Single winner — the first approved submission takes the full pool.
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Work window (per claim) */}
                  <div>
                    <label className={LABEL}>
                      <Clock size={12} className="text-green-400" /> Work window · per claim
                    </label>
                    <div className="flex flex-wrap gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
                      {WINDOWS.map((w) => (
                        <button
                          key={w.h}
                          type="button"
                          onClick={() => setWindowHours(w.h)}
                          className={cn(
                            "h-9 flex-1 rounded-xl px-2 text-[13px] font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]",
                            windowHours === w.h
                              ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                              : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
                          )}
                        >
                          {w.label}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[11.5px] text-ink-500">
                      Every claimer gets their own {WINDOWS.find((w) => w.h === windowHours)?.label} window from the moment THEY claim — miss it and their claim expires.
                    </p>
                  </div>

                  {/* NEW — Escrow deadline (listing-level, absolute) */}
                  <div>
                    <label className={LABEL}>
                      <CalendarClock size={12} className="text-green-400" /> Escrow deadline
                    </label>
                    <div className="flex gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
                      {DEADLINES.map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setRefundDays(d)}
                          className={cn(
                            "h-9 flex-1 rounded-xl px-2 text-[13px] font-bold transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]",
                            refundDays === d
                              ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                              : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
                          )}
                        >
                          {d}d
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[11.5px] leading-snug text-ink-500">
                      Refund unlocks <span className="font-bold text-ink-300">{deadlineDate(refundDays)}</span> — if winners
                      aren&apos;t paid out by then, your unspent funds become reclaimable.
                    </p>
                    {!windowFitsDeadline ? (
                      <p className="mt-1 text-[11.5px] font-semibold text-rose-300">
                        The {WINDOWS.find((w) => w.h === windowHours)?.label} work window must end before the escrow deadline — pick a longer deadline or a shorter window.
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : (
                /* ── STEP 3 · REVIEW & FUND ── */
                <div className="space-y-4">
                  {phase === "creating" ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-ink-500">
                      <Loader2 size={16} className="animate-spin" /> {fundMode ? "Loading the deal…" : "Saving your bounty…"}
                    </div>
                  ) : (
                    <>
                      {error ? (
                        <div className="flex items-start gap-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3">
                          <TriangleAlert size={15} className="mt-0.5 shrink-0 text-red-400" />
                          <p className="min-w-0 break-words text-[12px] leading-relaxed text-red-200">{error}</p>
                        </div>
                      ) : null}

                      {/* Deposit-landed banner (confirm retry mode) */}
                      {sentSig && phase !== "confirming" ? (
                        <div className="flex items-start gap-2.5 rounded-2xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-3">
                          <TriangleAlert size={15} className="mt-0.5 shrink-0 text-yellow-400" />
                          <div className="min-w-0 text-[12px] leading-relaxed text-yellow-100/90">
                            Deposit already sent on-chain (
                            <a
                              href={`https://explorer.solana.com/tx/${sentSig}${EXPLORER_CLUSTER_PARAM}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-mono underline decoration-yellow-400/50 underline-offset-2"
                            >
                              {shortSig(sentSig)}
                            </a>
                            ) — only the confirmation is pending. Retrying never deposits twice.
                          </div>
                        </div>
                      ) : null}

                      {/* Receipt card — WithdrawModal grammar */}
                      {receipt ? (
                        <div className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-900/40 divide-y divide-ink-700/70">
                          <div className="px-4 py-3">
                            <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">Escrow deposit</div>
                            <div className="flex items-baseline gap-2">
                              <span className="text-[17px] font-extrabold tabular-nums text-white">{amountLabel}</span>
                              {receipt.usd != null ? (
                                <span className="font-mono text-[12px] text-green-300/90">
                                  ≈ ${receipt.usd.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                                </span>
                              ) : null}
                            </div>
                          </div>
                          {receipt.winners > 1 ? (
                            <div className="px-4 py-3">
                              <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">Per winner</div>
                              {/* USD-FIRST (founder 2026-08-30). This printed
                                  the native per-winner figure ("≈ 1.6667 SOL")
                                  directly under a headline stated in dollars,
                                  mixing both denominations on one card. The
                                  dollar is now the figure; the native amount
                                  stays as the muted settlement detail, because
                                  it IS what each winner receives on chain.
                                  Token rewards keep their count as the
                                  headline — for those the count is the reward. */}
                              <div className="text-[13px] font-bold tabular-nums text-white">
                                {/* Same tightening as the balance below: the
                                    muted native amount is gone. A SOL split we
                                    cannot price is withheld; a TOKEN split
                                    keeps its count, because for a meme-coin
                                    bounty the count IS the reward. */}
                                {receipt.usd != null ? (
                                  <>
                                    ≈ ${(receipt.usd / receipt.winners).toLocaleString("en-US", { maximumFractionDigits: 2 })}
                                  </>
                                ) : receipt.symbol === "SOL" ? (
                                  <>—</>
                                ) : (
                                  <>
                                    ≈ {(receipt.amount / receipt.winners).toLocaleString("en-US", { maximumFractionDigits: 4 })} {receipt.symbol}
                                  </>
                                )}
                                <span className="ml-1.5 font-normal text-ink-400">× {receipt.winners} winners, equal split</span>
                              </div>
                            </div>
                          ) : null}
                          <div className="grid grid-cols-2 divide-x divide-ink-700/70">
                            <div className="px-4 py-3">
                              <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">Work window</div>
                              <div className="text-[13px] font-bold text-white">{receipt.windowLabel} per claim</div>
                            </div>
                            <div className="px-4 py-3">
                              <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">Refund unlocks</div>
                              <div className="text-[13px] font-bold text-white">{deadlineDate(receipt.refundDays)}</div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 px-4 py-3">
                            <Wallet size={13} className="shrink-0 text-ink-500" />
                            <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-300">
                              {readWindowSigner()?.address ? shortAddr(readWindowSigner()!.address) : "No wallet connected"}
                            </span>
                            {balance != null ? (
                              // USD-FIRST (founder 2026-08-30): the wallet
                              // balance printed raw SOL two lines under a
                              // dollar headline. It now leads with dollars
                              // when the rate is known, keeping the native
                              // figure muted beside it — a balance is the one
                              // number where hiding the settlement amount
                              // entirely would be unhelpful, since it is what
                              // the wallet actually holds.
                              <span className={cn("font-mono text-[12px] tabular-nums", insufficient ? "font-bold text-rose-300" : "text-ink-400")}>
                                {/* NO NATIVE FIGURE, not even muted. The
                                    previous version kept a small "3.5 SOL"
                                    beside the dollars on the grounds that a
                                    BALANCE is the one number where withholding
                                    is unhelpful. The rule tightened: no raw
                                    SOL reaches the eye on any surface, so the
                                    dollar figure is the whole answer. A SOL
                                    balance we cannot price is withheld rather
                                    than shown natively. */}
                                {receipt.symbol === "SOL" ? (
                                  solUsd != null ? (
                                    <>${(balance * solUsd).toLocaleString("en-US", { maximumFractionDigits: 2 })}</>
                                  ) : (
                                    <>—</>
                                  )
                                ) : (
                                  <>
                                    {balance.toLocaleString("en-US", { maximumFractionDigits: 4 })} {receipt.symbol}
                                  </>
                                )}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      ) : null}

                      {insufficient ? (
                        <p className="text-[11.5px] font-semibold text-rose-300">
                          {/* The "(plus a small network fee)" tail is gone:
                              network cost is folded into the figure, and
                              naming it separately is the line item the rule
                              removes. */}
                          Your wallet balance looks short for this deposit.
                        </p>
                      ) : null}

                      <p className="text-[11.5px] leading-relaxed text-ink-500">
                        Your wallet will ask you to approve moving <span className="font-bold text-ink-300">{amountLabel}</span> into
                        the bounty vault. If winners aren&apos;t paid out by{" "}
                        <span className="font-bold text-ink-300">{receipt ? deadlineDate(receipt.refundDays) : "the deadline"}</span>, the unspent
                        balance returns to you.
                      </p>

                      {/* Confirmations — at the point of commitment */}
                      <div className="space-y-2.5 rounded-xl border border-ink-700/60 bg-ink-900/40 p-3.5">
                        <Confirm checked={confirmLegal} onChange={setConfirmLegal} label={CONFIRM_LEGAL} />
                        <Confirm checked={confirmSpec} onChange={setConfirmSpec} label={CONFIRM_SPEC} />
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-ink-700 px-5 py-4">
              {step === 1 ? (
                <>
                  <p className="text-[11px] text-ink-500">
                    {step1Valid ? "Subscriber-only · reward escrowed on-chain" : "Add a title, description, and at least one deliverable"}
                  </p>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    disabled={!step1Valid}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
                  >
                    Continue <ArrowRight size={15} />
                  </button>
                </>
              ) : step === 2 ? (
                <>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-bold text-ink-300 transition hover:bg-ink-700 hover:text-white"
                  >
                    <ArrowLeft size={15} /> Back
                  </button>
                  <p className="min-w-0 flex-1 truncate text-center font-mono text-[11px] text-ink-500">
                    {amountValid
                      ? winners > 1
                        ? `${token.currency === "SOL" ? `$${amount}` : `${amount} ${token.symbol}`} · ${winners} winners · ≈${token.currency === "SOL" ? `$${(typedNum / winners).toFixed(2)}` : `${perWinner}`} each`
                        : `${token.currency === "SOL" ? `$${amount}` : `${amount} ${token.symbol}`} · 1 winner`
                      : minAmount > 0
                        ? token.currency === "SOL"
                          ? solUsd != null
                            ? `min $${Math.max(1, Math.ceil(minAmount * solUsd))}`
                            : "live price pending"
                          : `min ${minAmount} ${token.symbol}`
                        : " "}
                  </p>
                  <button
                    type="button"
                    onClick={goToFund}
                    disabled={!step2Valid}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
                  >
                    Review &amp; fund <ArrowRight size={15} />
                  </button>
                </>
              ) : (
                /* STEP 3 footer — the money CTA + stage-aware retry */
                <>
                  {!fundMode && !sentSig && (phase === "review" || phase === "failed") ? (
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-bold text-ink-300 transition hover:bg-ink-700 hover:text-white"
                    >
                      <ArrowLeft size={15} /> Back
                    </button>
                  ) : (
                    <span />
                  )}
                  {phase === "failed" ? (
                    <button
                      type="button"
                      onClick={retry}
                      className="inline-flex h-10 items-center gap-2 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97]"
                    >
                      {failStage === "confirm" ? "Retry confirmation" : failStage === "create" ? "Try again" : "Retry funding"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void fund()}
                      disabled={!canFire || busy}
                      className="inline-flex h-10 items-center gap-2 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
                    >
                      {busy ? <Loader2 size={15} className="animate-spin" /> : null}
                      {phase === "signing"
                        ? "Approve in your wallet…"
                        : phase === "confirming"
                          ? "Confirming on-chain…"
                          : phase === "creating"
                            ? "Saving…"
                            : escrowParams && !escrowParams.needsDeposit
                              ? "Post bounty"
                              : `Escrow ${amountLabel} & post`}
                    </button>
                  )}
                </>
              )}
            </div>
          </>
        )}

        {/* Discard-or-keep sheet — the guard attemptClose() raises once the
            form carries authored work. Its own scrim, Keep editing, or
            Escape all return to the wizard on the step it was left on. */}
        {confirmClose && (
          <div
            className="absolute inset-0 z-10 grid place-items-center bg-black/85 p-4 backdrop-blur-sm"
            onClick={(e) => e.target === e.currentTarget && setConfirmClose(false)}
          >
            <div
              role="alertdialog"
              aria-label="Discard this bounty?"
              className="w-full max-w-sm overflow-hidden rounded-2xl border border-ink-600 bg-ink-900 shadow-2xl"
            >
              <div className="px-5 pb-3 pt-5">
                <div className="text-base font-extrabold tracking-tight text-white">Discard this bounty?</div>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-400">
                  {bountyId
                    ? "Your bounty is already saved unlisted and can be funded later — but any edits you've made since are only in this window."
                    : "Your title, description, deliverables and reward settings only live in this window. Close now and they're gone."}
                </p>
              </div>
              <div className="border-t border-ink-700">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClose(false);
                    onClose();
                  }}
                  className="flex w-full items-center gap-2.5 border-b border-ink-700 px-5 py-3 text-left transition hover:bg-rose-500/10"
                >
                  <Trash2 size={14} className="text-rose-300" />
                  <span className="text-sm font-bold text-rose-300">Discard</span>
                </button>
                <button
                  type="button"
                  autoFocus
                  onClick={() => setConfirmClose(false)}
                  className="w-full px-5 py-3 text-left text-sm font-semibold text-ink-300 transition hover:bg-white/[0.05]"
                >
                  Keep editing
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Confirm({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          "mt-0.5 grid h-[18px] w-[18px] shrink-0 place-items-center rounded-md border transition",
          checked ? "border-green-400 bg-green-500 text-black" : "border-ink-600 bg-ink-900 text-transparent"
        )}
      >
        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </button>
      <span className="text-[12px] leading-snug text-ink-300">{label}</span>
    </label>
  );
}

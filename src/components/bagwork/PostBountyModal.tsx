"use client";

// Bag Work — CREATE BOUNTY, two clean steps on the Sigma ink/green system.
//
//   Step 1 · Details — title, summary, cue-card graphic, deliverables,
//                      content guardrails.
//   Step 2 · Rewards — reward token (SOL / USDC / any platform meme coin),
//                      total amount, WINNERS stepper with a live equal-split
//                      preview, work window, and the two confirmations.
//
// Multi-winner: the total reward is escrowed once at post; every approved
// winner redeems an equal share (total / winners). On a deployed
// bounty-escrow program the deposit is client-signed then verified
// server-side; under DEMO_MODE it funds directly (no funds move).

import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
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
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ixCreateBounty, sendBountyTx } from "@/lib/bagwork/escrow";
import { SOL_OPTION } from "@/lib/bagwork/reward";
import { CONFIRM_LEGAL, CONFIRM_SPEC } from "@/lib/bagwork/guidelines";
import type { RewardTokenOption } from "@/lib/bagwork/types";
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

const FIELD =
  "h-11 w-full rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-sm text-white placeholder:text-ink-500 transition-colors focus:border-green-400/50 focus:outline-none";
const LABEL = "mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-400";

function readWindowSigner(): { address: string } | null {
  return (globalThis as { __sigmaWalletSigner__?: { address: string } | null }).__sigmaWalletSigner__ ?? null;
}

function Stepper({ step }: { step: 1 | 2 }) {
  return (
    <div className="inline-flex items-center gap-1 rounded-full border border-ink-700 bg-ink-900 p-1">
      {[
        { n: 1 as const, label: "Details" },
        { n: 2 as const, label: "Rewards" },
      ].map((s) => (
        <span
          key={s.n}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide transition",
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

export function PostBountyModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [step, setStep] = useState<1 | 2>(1);

  // Step 1 — the work
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [graphicUrl, setGraphicUrl] = useState<string | null>(null);
  const [deliverables, setDeliverables] = useState<string[]>([]);
  const [draft, setDraft] = useState("");

  // Step 2 — winners, reward, duration
  const [token, setToken] = useState<RewardTokenOption>(SOL_OPTION);
  const [amount, setAmount] = useState("");
  const [winners, setWinners] = useState(1);
  const [windowHours, setWindowHours] = useState(72);
  const [confirmLegal, setConfirmLegal] = useState(false);
  const [confirmSpec, setConfirmSpec] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | { funded: boolean }>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, busy]);

  function addDeliverable() {
    const v = draft.trim();
    if (!v || deliverables.length >= 10) return;
    setDeliverables((d) => [...d, v.slice(0, 100)]);
    setDraft("");
  }

  const step1Valid = title.trim().length >= 3 && description.trim().length >= 1 && deliverables.length >= 1;
  const amountNum = Number(amount);
  const amountValid = Number.isFinite(amountNum) && amountNum > 0;
  const step2Valid = amountValid && confirmLegal && confirmSpec;

  const perWinner = useMemo(() => {
    if (!amountValid || winners < 1) return null;
    const share = amountNum / winners;
    return share.toLocaleString("en-US", { maximumFractionDigits: token.decimals >= 6 ? 4 : 2 });
  }, [amountValid, amountNum, winners, token.decimals]);

  function bumpWinners(delta: number) {
    setWinners((w) => Math.max(1, Math.min(50, w + delta)));
  }

  async function submit() {
    if (!step2Valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/bagwork/bounties", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          deliverables,
          graphicUrl: graphicUrl ?? undefined,
          winners,
          claimWindowHours: windowHours,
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
        }),
      });
      // Parse defensively: a hard 500 can return non-JSON, and the raw
      // SyntaxError text is not a user-facing message.
      const data = await res.json().catch(() => ({}) as Record<string, never>);
      if (!res.ok) {
        throw new Error(
          data.error === "DB_NOT_READY"
            ? "The bounty board isn't provisioned yet (database migration pending). Nothing was posted."
            : (data.message ?? data.error ?? "Could not post bounty. Please try again.")
        );
      }

      let funded = data.escrow?.escrowStatus === "FUNDED";
      if (data.escrow?.needsDeposit) {
        const signer = readWindowSigner();
        if (!signer) throw new Error("Connect a wallet to fund the escrow.");
        const poster = new PublicKey(signer.address);
        const mint: PublicKey | null = data.escrow.mint ? new PublicKey(data.escrow.mint) : null;
        const ix = ixCreateBounty({
          poster,
          bountyId: data.bountyId,
          amountRaw: BigInt(data.escrow.rewardRaw),
          winners: Number(data.escrow.winners ?? winners),
          refundAfter: Number(data.escrow.refundAfter),
          mint,
          posterToken: mint ? getAssociatedTokenAddressSync(mint, poster) : undefined,
        });
        const signature = await sendBountyTx([ix], signer.address);
        const conf = await fetch("/api/bagwork/escrow/confirm", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bountyId: data.bountyId, signature }),
        });
        const cd = await conf.json().catch(() => ({}) as Record<string, never>);
        if (!conf.ok) throw new Error(cd.message ?? cd.error ?? "Escrow deposit could not be confirmed.");
        funded = true;
      }

      onCreated();
      setDone({ funded });
      setBusy(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center px-4 py-6">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => !busy && onClose()} />
      <div className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-ink-700 px-5 py-4">
          <h3 className="text-base font-bold uppercase tracking-wide text-white">Create bounty</h3>
          {!done ? <Stepper step={step} /> : <span />}
          <button
            type="button"
            onClick={() => !busy && onClose()}
            aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-ink-700 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {done ? (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            {done.funded ? <CheckCircle2 size={40} className="text-green-400" /> : <Info size={40} className="text-amber-300" />}
            <p className="text-[15px] font-bold text-white">{done.funded ? "Bounty is live" : "Bounty saved"}</p>
            <p className="max-w-xs text-[13px] leading-relaxed text-ink-400">
              {done.funded
                ? winners > 1
                  ? `The full reward is escrowed. Each of the ${winners} winners redeems an equal share.`
                  : "Your reward is held in escrow and the bounty is on the board. It pays out on redeem."
                : "It stays unlisted until the bounty-escrow program is deployed and the reward is funded."}
            </p>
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
                      Cue-card graphic <span className="font-normal normal-case tracking-normal text-ink-500">optional</span>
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
              ) : (
                <div className="space-y-4">
                  {/* Reward token */}
                  <div>
                    <label className={LABEL}>Reward token</label>
                    <RewardTokenPicker value={token} onChange={setToken} />
                    <p className="mt-1.5 text-[11.5px] text-ink-500">
                      Pay in SOL, USDC, or any platform meme coin. The full pool is escrowed on-chain at post.
                    </p>
                  </div>

                  {/* Total reward */}
                  <div>
                    <label className={LABEL}>Total reward pool</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        placeholder={token.currency === "SOL" ? "3.5" : token.currency === "USDC" ? "500" : "2000000"}
                        className={cn(FIELD, "flex-1")}
                      />
                      <span className="inline-flex h-11 shrink-0 items-center rounded-xl border border-ink-700 bg-ink-800 px-3 font-mono text-[13px] font-bold text-white">
                        ${token.symbol}
                      </span>
                    </div>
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
                              {perWinner ? `≈ ${perWinner} ${token.symbol} each` : "— each"}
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

                  {/* Work window */}
                  <div>
                    <label className={LABEL}>
                      <Clock size={12} className="text-green-400" /> Work window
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

                  {/* Confirmations */}
                  <div className="space-y-2.5 rounded-xl border border-ink-700/60 bg-ink-900/40 p-3.5">
                    <Confirm checked={confirmLegal} onChange={setConfirmLegal} label={CONFIRM_LEGAL} />
                    <Confirm checked={confirmSpec} onChange={setConfirmSpec} label={CONFIRM_SPEC} />
                  </div>

                  {error ? <p className="text-[12px] font-semibold text-rose-300">{error}</p> : null}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-ink-700 px-5 py-4">
              {step === 1 ? (
                <>
                  <p className="text-[11px] text-ink-500">Subscriber-only · reward escrowed on-chain</p>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    disabled={!step1Valid}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
                  >
                    Continue to rewards <ArrowRight size={15} />
                  </button>
                </>
              ) : (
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
                        ? `${amount} ${token.symbol} · ${winners} winners · ≈${perWinner} each`
                        : `${amount} ${token.symbol} · 1 winner`
                      : " "}
                  </p>
                  <button
                    type="button"
                    onClick={submit}
                    disabled={!step2Valid || busy}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
                  >
                    {busy ? <Loader2 size={15} className="animate-spin" /> : null}
                    {busy ? "Posting…" : "Post bounty"}
                  </button>
                </>
              )}
            </div>
          </>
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

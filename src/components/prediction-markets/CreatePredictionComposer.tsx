"use client";

// CreatePredictionComposer — the Predictions V3 (real-money parimutuel) create
// flow. Replaces the legacy AMM SuggestMarketDrawer for new markets. Goal from
// the spec: "~5-second creation."
//
//   market type toggle (Crypto Price vs Live / Social)
//     → price:  asset (SOL / BTC) + comparator (≥ / ≤) + threshold (USD)
//     → social: the question
//   → DURATION SLIDER (5 min → 7 days, log-scaled — the ceiling comes from
//     src/lib/predictions/duration.ts, never a literal here)
//   → currency (SOL / USDC)
//   → optional graphic
//   → review & sign
//
// ── MONEY SAFETY ────────────────────────────────────────────────────────────
// This component is presentational w.r.t. funds. It ASSEMBLES the V3 market
// payload; the real on-chain `create_market` (0.1 SOL create fee + escrow
// init) is a wallet-signed action executed by the parent's `onCreate` handler
// (PredictionMarketsPageLayout wires it to useEscrow().createMarket + the DB
// persist). When `onCreate` is wired the success state is a REAL receipt —
// the market exists on-chain and the fee was paid, with the tx signature when
// the handler returns it. Only the default no-op stub keeps the legacy
// "activates once the escrow program is deployed" copy.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  ImageIcon,
  Loader2,
  Radio,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  MIN_DURATION_SEC,
  MAX_DURATION_SEC,
} from "@/lib/predictions/duration";
import { EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

/* ── Domain constants (mirror the V3 spec + escrow program) ───────────────── */

// Duration bounds come from the shared policy module: 7-day product max
// (founder 2026-08-24), clamped to what the DEPLOYED escrow program
// accepts — see src/lib/predictions/duration.ts for the redeploy flip.
const MIN_SEC = MIN_DURATION_SEC;
const MAX_SEC = MAX_DURATION_SEC;
const PLATFORM_FEE_BPS = 400;
const CREATOR_FEE_BPS = 100;
const TOTAL_FEE_PCT = (PLATFORM_FEE_BPS + CREATOR_FEE_BPS) / 100; // 5

// Pyth pull-oracle feed ids (mainnet). Shown so the creator/auditor can verify
// the exact feed the escrow program will read at resolve. Start set: SOL + BTC.
const PRICE_ASSETS = [
  {
    key: "SOL" as const,
    label: "SOL",
    name: "Solana",
    feedId:
      "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    tint: "#14F195",
  },
  {
    key: "BTC" as const,
    label: "BTC",
    name: "Bitcoin",
    feedId:
      "0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
    tint: "#F7931A",
  },
];
type PriceAssetKey = (typeof PRICE_ASSETS)[number]["key"];

// Escrow RAIL picker — the on-chain asset the market settles in. Asset
// names stay (the creator genuinely picks the escrow asset); every
// user-facing FIGURE is dollars (USD-first 2026-08-23).
const CURRENCIES = [
  { key: "SOL" as const, label: "SOL", sub: "native escrow", glyph: "◎" },
  { key: "USDC" as const, label: "USDC", sub: "dollar escrow", glyph: "$" },
];
type CurrencyKey = (typeof CURRENCIES)[number]["key"];

type MarketType = "price" | "social";
type Comparator = "GTE" | "LTE";

const QUESTION_MAX = 140;
const QUESTION_MIN = 12;
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

// Shared field chrome — inset well over the dark sheet, emerald focus accent.
const inputCls =
  "w-full rounded-[14px] bg-ink-950/60 border border-ink-700/70 px-3.5 py-2.5 text-[14px] text-white placeholder-ink-500 transition-colors duration-150 hover:border-ink-600/80 focus:outline-none focus:border-emerald-400/70 focus:ring-2 focus:ring-emerald-400/15 focus:bg-ink-950/80";

/* ── Duration helpers — log scale so the short end (where most markets live)
 *    gets the most slider resolution. ──────────────────────────────────────── */

const LOG_RATIO = Math.log(MAX_SEC / MIN_SEC); // ln(288)
function ratioToSec(r: number): number {
  return MIN_SEC * Math.exp(LOG_RATIO * clamp01(r));
}
function secToRatio(s: number): number {
  return clamp01(Math.log(s / MIN_SEC) / LOG_RATIO);
}
function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}
// Snap raw seconds to a "nice" grid that gets coarser as the duration grows.
function snapSec(s: number): number {
  let snapped: number;
  if (s <= 3600) snapped = Math.round(s / 300) * 300; // ≤1h → 5m grid
  else if (s <= 6 * 3600) snapped = Math.round(s / 900) * 900; // ≤6h → 15m grid
  else if (s <= 48 * 3600) snapped = Math.round(s / 3600) * 3600; // ≤2d → 1h grid
  else snapped = Math.round(s / (6 * 3600)) * (6 * 3600); // >2d → 6h grid
  return Math.min(MAX_SEC, Math.max(MIN_SEC, snapped));
}
function fmtDuration(s: number): string {
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.round((s % 3600) / 60);
  if (d && h) return `${d}d ${h}h`;
  if (d) return `${d}d`;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

// Presets past the active ceiling are dropped, so the row stays honest
// while the deployed program still caps at 24h and grows to the 7-day
// policy the moment the redeploy flip lands (duration.ts).
const PRESETS = [
  { label: "5m", sec: 300 },
  { label: "15m", sec: 900 },
  { label: "1h", sec: 3600 },
  { label: "6h", sec: 21_600 },
  { label: "24h", sec: 86_400 },
  { label: "3d", sec: 3 * 86_400 },
  { label: "7d", sec: 7 * 86_400 },
].filter((p) => p.sec <= MAX_SEC);

/* ── Payload type (what a wired backend / wallet-sign step would consume) ──── */

export interface CreateMarketPayload {
  engine: "PARIMUTUEL";
  resolutionKind: "PRICE_PYTH" | "LIVE_SOCIAL";
  question: string;
  currency: CurrencyKey;
  durationSeconds: number;
  // price-only
  asset?: PriceAssetKey;
  pythFeedId?: string;
  comparator?: Comparator;
  thresholdUsd?: number;
  imageUrl?: string | null;
  platformFeeBps: number;
  creatorFeeBps: number;
}

export interface CreatedMarketResult {
  /** Confirmed on-chain tx signature of the create_market, when available —
   *  shown in the success receipt with an explorer link. */
  signature?: string;
}

export interface CreatePredictionComposerProps {
  open: boolean;
  onClose: () => void;
  /** Wallet-sign seam — see MONEY SAFETY. Default no-op resolves instantly.
   *  Wired handlers may return the confirmed tx signature so the success
   *  state can link the on-chain receipt. */
  onCreate?: (
    payload: CreateMarketPayload
  ) => Promise<CreatedMarketResult | void> | CreatedMarketResult | void;
}

export function CreatePredictionComposer({
  open,
  onClose,
  onCreate,
}: CreatePredictionComposerProps) {
  // USD-first: the create fee is stated at the live rate.
  const { price: composerSolUsd } = useSolUsd();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // ── form state ──
  const [type, setType] = useState<MarketType>("price");
  const [asset, setAsset] = useState<PriceAssetKey>("SOL");
  const [comparator, setComparator] = useState<Comparator>("GTE");
  const [threshold, setThreshold] = useState("");
  const [question, setQuestion] = useState("");
  const [durationSec, setDurationSec] = useState(3600); // default 1h
  const [currency, setCurrency] = useState<CurrencyKey>("SOL");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);

  // ── submit state ──
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // Whether the success state reflects a REAL executed on-chain create
  // (onCreate was wired and resolved — the 0.1 SOL fee was paid) vs the
  // unwired no-op stub — and the tx signature when the handler returned
  // one. Drives which DoneState copy renders.
  const [createdOnChain, setCreatedOnChain] = useState(false);
  const [createdSig, setCreatedSig] = useState<string | null>(null);

  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset on each open.
  useEffect(() => {
    if (!open) return;
    setType("price");
    setAsset("SOL");
    setComparator("GTE");
    setThreshold("");
    setQuestion("");
    setDurationSec(3600);
    setCurrency("SOL");
    setImageFile(null);
    setImagePreview(null);
    setSubmitting(false);
    setError(null);
    setDone(false);
    setCreatedOnChain(false);
    setCreatedSig(null);
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, [open]);

  // ESC + scroll lock.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose, submitting]);

  // Image preview object URL.
  useEffect(() => {
    if (!imageFile) {
      setImagePreview(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    []
  );

  const activeAsset = PRICE_ASSETS.find((a) => a.key === asset)!;
  const thresholdNum = Number(threshold);
  const thresholdValid = threshold.trim() !== "" && Number.isFinite(thresholdNum) && thresholdNum > 0;

  // Auto-composed question for price markets — the user never types it.
  const composedQuestion = useMemo(() => {
    if (type === "price") {
      const dir = comparator === "GTE" ? "above" : "below";
      const amt = thresholdValid
        ? `$${thresholdNum.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
        : "$—";
      return `Will ${activeAsset.label} be ${dir} ${amt} in ${fmtDuration(durationSec)}?`;
    }
    return question.trim();
  }, [type, comparator, thresholdValid, thresholdNum, activeAsset.label, durationSec, question]);

  // FAIL CLOSED (founder 2026-08-30). The create fee is a REAL on-chain
  // lamport transfer to config.platform_wallet (prediction-escrow lib.rs:
  // 163-173, `if config.create_fee_lamports > 0 { system_program::transfer(…) }`).
  // Without an oracle term the copy degraded from "~$X to create" to "small
  // create fee" and the market was still created and the fee still paid — a
  // charge the creator was never shown a number for.
  // ── SOCIAL MARKETS NO LONGER CREATE ON CHAIN ──
  //
  // A social market creates as Resolution::HOST, and create_market sets
  // `market.resolver = creator` — the creator would decide their own payout
  // with nothing staked. The mirror route refuses to record one and the page
  // layout refuses to sign one, so offering a live Create button here would
  // walk the user into a wallet prompt for a market that cannot exist.
  //
  // The submit is disabled and the panel explains where social markets DO
  // live (the suggest flow, which creates a platform-ledger market whose
  // outcome can be challenged) rather than failing at the last step.
  const onChainCreateBlocked = type === "social";

  const canSubmit = useMemo(() => {
    if (onChainCreateBlocked) return false;
    if (composerSolUsd == null) return false;
    if (type === "price") return thresholdValid;
    return question.trim().length >= QUESTION_MIN;
  }, [type, thresholdValid, question, composerSolUsd, onChainCreateBlocked]);

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    e.target.value = "";
    if (!f) return;
    if (!f.type.startsWith("image/")) return setError("Image files only.");
    if (f.size > IMAGE_MAX_BYTES) return setError("Image must be under 8MB.");
    setError(null);
    setImageFile(f);
  }

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (submitting || done) return;
      setError(null);

      if (onChainCreateBlocked) {
        setError(
          "Social markets don't settle on chain — the program would name you as the resolver of your own market. Use Suggest a market instead; it runs on the platform ledger, where the outcome can be challenged."
        );
        return;
      }
      if (type === "price" && !thresholdValid) {
        setError("Enter a target price above 0.");
        return;
      }

      setSubmitting(true);
      try {
        // Upload the optional cover image FIRST (before the wallet-signed
        // create) so the payload carries a real URL instead of silently
        // discarding the file — same POST /api/upload/prediction-market
        // seam the admin PredictionMarketManager uses. A failed upload
        // aborts with the error surfaced so nothing is lost quietly.
        let imageUrl: string | null = null;
        if (imageFile) {
          const form = new FormData();
          form.append("file", imageFile);
          const uploadRes = await fetch("/api/upload/prediction-market", {
            method: "POST",
            body: form,
          });
          const uploadData = (await uploadRes.json().catch(() => ({}))) as {
            publicUrl?: string;
            message?: string;
            error?: string;
          };
          if (!uploadRes.ok || !uploadData.publicUrl) {
            throw new Error(
              uploadData.message ??
                uploadData.error ??
                "Cover image upload failed — try again or remove the image."
            );
          }
          imageUrl = uploadData.publicUrl;
        }

        // ⚠️ PRICE_PYTH HAS NO RESOLVE PATH IN THIS APP YET (2026-08-29).
        // On chain, resolve() for PricePyth is permissionless — but it needs a
        // fresh Pyth PriceUpdateV2 posted and resolve called, and NOTHING in
        // this app does that: the only resolve UI gates itself off for these
        // markets (ParimutuelActions computes `isHost` as
        // `m.resolution !== Resolution.PRICE_PYTH`), and vercel.json has no
        // prediction-escrow resolve cron. So a price market takes bets and then
        // sits until someone resolves it by hand or the 90-day claim grace
        // forfeits the pot.
        //
        // NOT blocked here: the escrow program is devnet-only, so no real funds
        // are at stake today, and the founder may be wiring the Pyth resolver.
        // This must NOT reach mainnet unresolved — either ship the resolver
        // (a cron posting the price update and calling resolve) or stop
        // offering `type === "price"` in this composer.
        const payload: CreateMarketPayload = {
          engine: "PARIMUTUEL",
          resolutionKind: type === "price" ? "PRICE_PYTH" : "LIVE_SOCIAL",
          question: composedQuestion,
          currency,
          durationSeconds: durationSec,
          imageUrl,
          platformFeeBps: PLATFORM_FEE_BPS,
          creatorFeeBps: CREATOR_FEE_BPS,
          ...(type === "price"
            ? {
                asset,
                pythFeedId: activeAsset.feedId,
                comparator,
                thresholdUsd: thresholdNum,
              }
            : {}),
        };

        // Wired handlers (the page layout) run the wallet-signed
        // create_market + DB persist here and may return the confirmed tx
        // signature; the default no-op stub resolves instantly.
        const res = (await onCreate?.(payload)) as
          | CreatedMarketResult
          | undefined;
        setCreatedOnChain(!!onCreate);
        setCreatedSig(res?.signature ?? null);
        setDone(true);
        // Real on-chain creates keep the receipt up until the user
        // dismisses it — auto-vanishing a receipt for a paid create
        // invites a duplicate market. Only the unwired no-op stub keeps
        // the legacy auto-close. (Same rule as ParimutuelBetSheet.)
        if (!onCreate) {
          closeTimer.current = setTimeout(() => onClose(), 2200);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not create market.");
      } finally {
        setSubmitting(false);
      }
    },
    [
      submitting,
      done,
      type,
      question,
      thresholdValid,
      composedQuestion,
      currency,
      durationSec,
      imageFile,
      asset,
      activeAsset.feedId,
      comparator,
      thresholdNum,
      onCreate,
      onClose,
    ,
      onChainCreateBlocked,
    ]
  );

  if (!mounted) return null;

  return createPortal(
    <>
      {/* Backdrop */}
      <div
        className={cn(
          "fixed inset-0 z-[300] bg-black/65 backdrop-blur-md transition-opacity duration-300",
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={() => {
          if (!submitting) onClose();
        }}
        aria-hidden
      />

      {/* Sheet */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Create prediction market"
        className={cn(
          "fixed inset-x-0 bottom-0 z-[310] rounded-t-[28px] bg-ink-900",
          "flex flex-col max-h-[92dvh] mx-auto max-w-[540px]",
          "transition-transform duration-300 ease-out",
          open ? "translate-y-0" : "translate-y-full"
        )}
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
          boxShadow: [
            "0 -24px 64px -12px rgba(0,0,0,0.78)",
            "0 -1px 0 0 rgba(255,255,255,0.08) inset",
            "0 0 36px -8px rgba(16,185,129,0.20)",
          ].join(", "),
        }}
      >
        {/* Grab handle */}
        <div className="flex items-center justify-center pt-2.5 pb-1 shrink-0">
          <div className="h-[5px] w-12 rounded-full bg-ink-600/80" />
        </div>

        {/* Header */}
        <div className="shrink-0 relative px-5 pt-1.5 pb-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[21px] font-extrabold text-white leading-tight tracking-tight inline-flex items-center gap-2">
                <Sparkles size={17} className="text-emerald-300" />
                New market
              </h2>
              <p className="text-[12.5px] text-ink-300 mt-1 leading-snug">
                Real-money parimutuel · winners split the pot, minus{" "}
                <span className="font-bold text-emerald-300">{TOTAL_FEE_PCT}%</span>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => !submitting && onClose()}
              aria-label="Close"
              className="h-9 w-9 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white bg-ink-800/70 hover:bg-ink-700 border border-ink-700/60 hover:border-ink-600 transition shrink-0"
            >
              <X size={15} />
            </button>
          </div>
          <Hairline className="bottom-0" />
        </div>

        {done ? (
          <DoneState
            question={composedQuestion}
            currency={currency}
            durationSec={durationSec}
            created={createdOnChain}
            signature={createdSig}
            onClose={onClose}
          />
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
            <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-4">
              {/* Market type toggle */}
              <Segmented
                options={[
                  { key: "price", label: "Crypto price", icon: <TrendingUp size={14} /> },
                  { key: "social", label: "Live / Social", icon: <Radio size={14} /> },
                ]}
                value={type}
                onChange={(v) => setType(v as MarketType)}
              />

              {/* Social markets don't settle on chain — say so HERE, at the
                  moment the tab is picked, rather than letting the user fill
                  the whole form and fail at Create. */}
              {onChainCreateBlocked ? (
                <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] px-4 py-3">
                  <p className="text-[12.5px] font-bold text-amber-300">
                    Social markets don&rsquo;t settle on chain
                  </p>
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-300">
                    On chain, the escrow program names the market&rsquo;s creator as its
                    resolver &mdash; you would be deciding your own payout. Social markets run
                    on the platform ledger instead, where the outcome is proposed, opened to
                    challenge, and settled by arbitration.
                  </p>
                  <p className="mt-1.5 text-[12px] leading-relaxed text-ink-400">
                    Use <span className="font-semibold text-ink-200">Suggest a market</span> to
                    create one. Crypto price markets still settle on chain, trustlessly, from a
                    price feed.
                  </p>
                </div>
              ) : null}

              {type === "price" ? (
                <div className="space-y-4">
                  {/* Asset */}
                  <FieldLabel>Asset</FieldLabel>
                  <div className="grid grid-cols-2 gap-2.5 -mt-1.5">
                    {PRICE_ASSETS.map((a) => {
                      const on = a.key === asset;
                      return (
                        <button
                          key={a.key}
                          type="button"
                          onClick={() => setAsset(a.key)}
                          className={cn(
                            "flex items-center gap-2.5 rounded-2xl px-3.5 py-3 border transition text-left",
                            on
                              ? "bg-ink-800 border-ink-500"
                              : "bg-ink-900/50 border-ink-700/70 hover:border-ink-600"
                          )}
                          style={on ? { boxShadow: `0 0 0 1px ${a.tint}40, 0 0 18px -6px ${a.tint}55` } : undefined}
                        >
                          <span
                            className="h-8 w-8 rounded-full inline-flex items-center justify-center text-[13px] font-black shrink-0"
                            style={{ background: `${a.tint}22`, color: a.tint }}
                          >
                            {a.label[0]}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-[13.5px] font-bold text-white leading-none">
                              {a.label}
                            </span>
                            <span className="block text-[11px] text-ink-400 mt-1 leading-none">
                              {a.name}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Comparator + threshold */}
                  <div>
                    <FieldLabel>Resolves YES if {activeAsset.label} is…</FieldLabel>
                    <div className="flex items-stretch gap-2.5">
                      <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-ink-950/60 border border-ink-700/60 shrink-0">
                        <CompButton
                          on={comparator === "GTE"}
                          onClick={() => setComparator("GTE")}
                          icon={<ArrowUp size={13} />}
                          label="Above"
                        />
                        <CompButton
                          on={comparator === "LTE"}
                          onClick={() => setComparator("LTE")}
                          icon={<ArrowDown size={13} />}
                          label="Below"
                        />
                      </div>
                      <div className="relative flex-1">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400 text-[15px] font-bold pointer-events-none">
                          $
                        </span>
                        <input
                          inputMode="decimal"
                          value={threshold}
                          onChange={(e) =>
                            setThreshold(e.target.value.replace(/[^0-9.]/g, ""))
                          }
                          placeholder="180.00"
                          className={cn(inputCls, "pl-7 text-[15px] font-semibold tabular-nums")}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div>
                  <FieldLabel hint={`${question.length}/${QUESTION_MAX}`}>Question</FieldLabel>
                  <textarea
                    value={question}
                    onChange={(e) => setQuestion(e.target.value.slice(0, QUESTION_MAX))}
                    rows={2}
                    placeholder="Will the host hit 10k viewers this stream?"
                    className={cn(inputCls, "resize-none leading-relaxed")}
                  />
                  {/* This line used to read "Resolved by you (the host) when
                      time's up" — which is now the OPPOSITE of what happens,
                      and it sat directly under the panel saying so. Host
                      self-resolution is exactly the path that was removed. */}
                  <p className="text-[11px] text-ink-400 mt-1.5">
                    Outcomes are proposed with a source, open to challenge, then settled — the
                    host doesn&rsquo;t call their own market.
                  </p>
                </div>
              )}

              {/* Duration slider — the centerpiece */}
              <DurationSlider value={durationSec} onChange={setDurationSec} />

              {/* Currency */}
              <div>
                <FieldLabel>Bet currency</FieldLabel>
                <div className="grid grid-cols-2 gap-2.5">
                  {CURRENCIES.map((c) => {
                    const on = c.key === currency;
                    return (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => setCurrency(c.key)}
                        className={cn(
                          "flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 border transition",
                          on
                            ? "bg-emerald-500/10 border-emerald-400/50"
                            : "bg-ink-900/50 border-ink-700/70 hover:border-ink-600"
                        )}
                      >
                        <span
                          className={cn(
                            "h-7 w-7 rounded-full inline-flex items-center justify-center text-[14px] font-black",
                            on ? "bg-emerald-400/20 text-emerald-200" : "bg-ink-800 text-ink-300"
                          )}
                        >
                          {c.glyph}
                        </span>
                        <span className="text-left">
                          <span className={cn("block text-[13.5px] font-bold leading-none", on ? "text-white" : "text-ink-200")}>
                            {c.label}
                          </span>
                          <span className="block text-[10.5px] text-ink-500 mt-0.5 leading-none">
                            {c.sub}
                          </span>
                        </span>
                        {on && <Check size={15} className="ml-auto text-emerald-300" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional graphic */}
              <div>
                <FieldLabel hint="optional">Graphic</FieldLabel>
                {imagePreview ? (
                  <div className="relative rounded-2xl overflow-hidden border border-ink-700/70">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={imagePreview} alt="" className="w-full aspect-[16/9] object-cover" />
                    <button
                      type="button"
                      onClick={() => setImageFile(null)}
                      className="absolute top-2 right-2 h-8 w-8 rounded-full bg-black/70 border border-white/15 inline-flex items-center justify-center text-white hover:bg-black/90 transition"
                      aria-label="Remove image"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <label className="flex items-center gap-3 px-3.5 py-3 rounded-2xl border border-dashed border-ink-700/70 bg-ink-900/40 cursor-pointer hover:border-ink-600 hover:bg-ink-900/70 transition">
                    <span className="h-8 w-8 rounded-full bg-ink-800 border border-ink-700 inline-flex items-center justify-center text-ink-300 shrink-0">
                      <ImageIcon size={14} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[12.5px] font-semibold text-ink-200 leading-none">
                        Add a cover image
                      </span>
                      <span className="block text-[10.5px] text-ink-500 mt-1 leading-none">
                        Auto-generated from the asset if you skip it
                      </span>
                    </span>
                    <input type="file" accept="image/*" onChange={onFileChange} className="hidden" />
                  </label>
                )}
              </div>

              {/* Live preview card */}
              <PreviewCard
                question={composedQuestion || "Your market question…"}
                tint={type === "price" ? activeAsset.tint : "#10B981"}
                durationSec={durationSec}
                currency={currency}
              />

              {error && (
                <div className="rounded-2xl border border-red-500/40 bg-red-500/10 px-3.5 py-3 text-[13px] font-semibold text-red-200">
                  {error}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="shrink-0 relative px-5 pt-2.5 pb-4">
              <Hairline className="top-0" />
              <div className="flex items-center justify-between mb-2.5 px-0.5">
                <span className="text-[11px] text-ink-400 inline-flex items-center gap-1.5">
                  <Clock size={12} />
                  Closes in {fmtDuration(durationSec)} · {TOTAL_FEE_PCT}% fee
                </span>
                <span className="text-[11px] text-ink-500">
                  {composerSolUsd != null
                    ? `~$${(0.1 * composerSolUsd).toFixed(2)} to create`
                    : "small create fee"}
                </span>
              </div>
              <button
                type="submit"
                disabled={!canSubmit || submitting}
                className={cn(
                  "w-full rounded-2xl py-3.5 text-[14px] font-extrabold tracking-tight transition-all duration-200 inline-flex items-center justify-center gap-2",
                  !canSubmit || submitting
                    ? "bg-emerald-500/15 border border-emerald-500/25 text-emerald-300/70 cursor-not-allowed"
                    : "bg-gradient-to-b from-emerald-400 to-emerald-500 text-black border border-emerald-300/60 hover:from-emerald-300 hover:to-emerald-400 active:scale-[0.985]"
                )}
                style={
                  !canSubmit || submitting
                    ? undefined
                    : {
                        boxShadow:
                          "0 10px 28px -8px rgba(16,185,129,0.55), 0 1px 0 0 rgba(255,255,255,0.25) inset",
                      }
                }
              >
                {submitting ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Preparing…
                  </>
                ) : (
                  "Create market"
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </>,
    document.body
  );
}

/* ── Duration slider ──────────────────────────────────────────────────────── */

function DurationSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (s: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const ratio = secToRatio(value);

  const setFromClientX = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const r = (clientX - rect.left) / rect.width;
      onChange(snapSec(ratioToSec(r)));
    },
    [onChange]
  );

  const onPointerDown = (e: React.PointerEvent) => {
    dragging.current = true;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setFromClientX(e.clientX);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (dragging.current) setFromClientX(e.clientX);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    dragging.current = false;
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    // Arrow keys nudge by one snap step (log-aware).
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      onChange(snapSec(ratioToSec(Math.max(0, ratio - 0.025))));
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      onChange(snapSec(ratioToSec(Math.min(1, ratio + 0.025))));
    }
  };

  const pct = `${(ratio * 100).toFixed(2)}%`;

  return (
    <div>
      <div className="flex items-baseline justify-between mb-2.5">
        <FieldLabel className="mb-0">Duration</FieldLabel>
        <div className="text-right">
          <span
            className="text-[24px] font-extrabold text-white tabular-nums leading-none"
            style={{ textShadow: "0 0 18px rgba(16,185,129,0.35)" }}
          >
            {fmtDuration(value)}
          </span>
        </div>
      </div>

      {/* Track */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Market duration"
        aria-valuemin={MIN_SEC}
        aria-valuemax={MAX_SEC}
        aria-valuenow={value}
        aria-valuetext={fmtDuration(value)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={onKeyDown}
        className="relative h-9 flex items-center cursor-pointer select-none touch-none outline-none group"
      >
        {/* rail */}
        <div className="absolute inset-x-0 h-2 rounded-full bg-ink-800 border border-ink-700/60 overflow-hidden">
          <div
            className="h-full rounded-full"
            style={{
              width: pct,
              background: "linear-gradient(90deg, #059669, #34d399)",
            }}
          />
        </div>
        {/* thumb */}
        <div
          className="absolute -ml-3 h-6 w-6 rounded-full bg-white border-2 border-emerald-400 transition-transform group-active:scale-110"
          style={{
            left: pct,
            boxShadow: "0 2px 8px rgba(0,0,0,0.5), 0 0 14px rgba(16,185,129,0.6)",
          }}
        />
      </div>

      {/* Presets */}
      <div className="flex items-center gap-1.5 mt-3">
        {PRESETS.map((p) => {
          const on = value === p.sec;
          return (
            <button
              key={p.label}
              type="button"
              onClick={() => onChange(p.sec)}
              className={cn(
                "flex-1 py-1.5 rounded-lg text-[11.5px] font-bold tabular-nums transition border",
                on
                  ? "bg-emerald-500/15 border-emerald-400/50 text-emerald-200"
                  : "bg-ink-900/50 border-ink-700/60 text-ink-400 hover:text-ink-200 hover:border-ink-600"
              )}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ── Small presentational helpers ─────────────────────────────────────────── */

function Segmented({
  options,
  value,
  onChange,
}: {
  options: { key: string; label: string; icon: React.ReactNode }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-ink-950/60 border border-ink-700/60">
      {options.map((o) => {
        const on = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            onClick={() => onChange(o.key)}
            className={cn(
              "inline-flex items-center justify-center gap-2 py-2.5 rounded-xl text-[13px] font-bold transition",
              on ? "bg-ink-700 text-white shadow-sm" : "text-ink-400 hover:text-ink-200"
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function CompButton({
  on,
  onClick,
  icon,
  label,
}: {
  on: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-[12.5px] font-bold transition",
        on ? "bg-emerald-500/20 text-emerald-200" : "text-ink-400 hover:text-ink-200"
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function FieldLabel({
  children,
  hint,
  className,
}: {
  children: React.ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline justify-between mb-2", className)}>
      <span
        className="text-[10.5px] uppercase font-bold text-ink-200"
        style={{ letterSpacing: "0.14em" }}
      >
        {children}
      </span>
      {hint && <span className="text-[10.5px] text-ink-500 normal-case tracking-normal">{hint}</span>}
    </div>
  );
}

function Hairline({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn("absolute left-5 right-5 h-px", className)}
      style={{
        background:
          "linear-gradient(90deg, transparent, rgba(255,255,255,0.08) 20%, rgba(255,255,255,0.08) 80%, transparent)",
      }}
    />
  );
}

function PreviewCard({
  question,
  tint,
  durationSec,
  currency,
}: {
  question: string;
  tint: string;
  durationSec: number;
  currency: CurrencyKey;
}) {
  return (
    <div
      className="rounded-2xl p-3.5 border bg-ink-950/50"
      style={{ borderColor: `${tint}33` }}
    >
      <div className="flex items-center justify-between mb-2">
        <span className="text-[10px] uppercase font-bold tracking-[0.14em] text-ink-500">
          Preview
        </span>
        <span
          className="text-[10px] font-bold px-2 py-0.5 rounded-full"
          style={{ background: `${tint}1f`, color: tint }}
        >
          {currency} · {fmtDuration(durationSec)}
        </span>
      </div>
      <p className="text-[14px] font-bold text-white leading-snug">{question}</p>
      <div className="flex gap-2 mt-3">
        <div className="flex-1 rounded-xl bg-emerald-500/10 border border-emerald-400/30 py-1.5 text-center">
          <span className="text-[12px] font-extrabold text-emerald-300">YES</span>
        </div>
        <div className="flex-1 rounded-xl bg-rose-500/10 border border-rose-400/30 py-1.5 text-center">
          <span className="text-[12px] font-extrabold text-rose-300">NO</span>
        </div>
      </div>
    </div>
  );
}

function DoneState({
  question,
  currency,
  durationSec,
  created,
  signature,
  onClose,
}: {
  question: string;
  currency: CurrencyKey;
  durationSec: number;
  /** True when `onCreate` was wired and resolved — the market was CREATED
   *  on-chain and the 0.1 SOL create fee was paid. False only for the
   *  unwired no-op stub. */
  created: boolean;
  signature: string | null;
  onClose: () => void;
}) {
  // USD-first: the create fee is stated at the live rate.
  const { price: composerSolUsd } = useSolUsd();
  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 flex flex-col items-center text-center">
      <div
        className="h-16 w-16 rounded-full inline-flex items-center justify-center bg-emerald-500/15 border border-emerald-400/40 mb-4"
        style={{ boxShadow: "0 0 32px -6px rgba(16,185,129,0.5)" }}
      >
        <Check size={28} className="text-emerald-300" />
      </div>
      {created ? (
        // Real executed create — receipt copy + tx signature / explorer
        // link (grammar copied from ParimutuelBetSheet's DoneState).
        <>
          <h3 className="text-[18px] font-extrabold text-white">
            Market is live
          </h3>
          <p className="text-[13px] text-ink-300 mt-1.5 max-w-[340px] leading-relaxed">
            <span className="font-semibold text-white">“{question}”</span> is
            created on-chain ({currency} escrow, {fmtDuration(durationSec)}).
            Your{" "}
            {composerSolUsd != null
              ? `~$${(0.1 * composerSolUsd).toFixed(2)}`
              : "small"}{" "}
            create fee opened the escrow — every bet and payout is verifiable
            on Solscan.
          </p>
          {signature && (
            <div className="mt-4 w-full max-w-[320px] rounded-xl border border-green-400/50 bg-green-500/15 px-3 py-2 text-left space-y-1">
              <div className="font-mono text-[10px] text-green-100/90 break-all">
                tx: {signature.slice(0, 32)}…
              </div>
              <a
                href={`https://explorer.solana.com/tx/${signature}${EXPLORER_CLUSTER_PARAM}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-[11px] underline text-green-300 hover:text-green-200"
              >
                View on Solana Explorer
              </a>
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            className="mt-5 w-full max-w-[320px] h-10 rounded-xl bg-white/10 border border-white/15 text-white text-[12px] font-extrabold tracking-wide hover:bg-white/15 transition"
          >
            Done
          </button>
        </>
      ) : (
        // Unwired no-op stub — nothing was signed; keep the legacy
        // pre-deploy copy.
        <>
          <h3 className="text-[18px] font-extrabold text-white">Market ready</h3>
          <p className="text-[13px] text-ink-300 mt-1.5 max-w-[340px] leading-relaxed">
            Sign in your wallet to post{" "}
            <span className="font-semibold text-white">“{question}”</span> on-chain
            ({currency} escrow, {fmtDuration(durationSec)}). Your{" "}
            {composerSolUsd != null
              ? `~$${(0.1 * composerSolUsd).toFixed(2)}`
              : "small"}{" "}
            create fee opens the escrow — every bet and payout is verifiable
            on Solscan.
          </p>
          <div className="mt-4 px-3 py-1.5 rounded-full bg-ink-800/70 border border-ink-700 text-[11px] text-ink-400">
            On-chain creation activates once the escrow program is deployed.
          </div>
        </>
      )}
    </div>
  );
}

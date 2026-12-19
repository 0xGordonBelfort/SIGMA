"use client";

// Auctions — CREATE AUCTION, three beats mirroring PostBountyModal exactly.
//
//   Step 1 · Item   — NFT vs loot box (loot boxes platform-only), title,
//                     cover image + glyph, tier tone, description; loot-box
//                     odds table with a live cube preview.
//   Step 2 · Terms  — currency (diamonds; SOL is closed until on-chain
//                     escrow lands), start price (client-min + USD mirror),
//                     min increment, optional reserve, duration (no minimum).
//   Step 3 · List   — the checkout, WithdrawModal ceremony: a receipt card
//                     (item, currency, start, increment, reserve, ends date),
//                     then a CTA that publishes the platform-seller listing,
//                     walking creating → review → confirming → live. The
//                     memo listing signature is deleted (decision 10).
//
// Failure architecture (identical to the Bag Work create flow):
//   • The DRAFT row is created ON ENTERING step 3 (payload snapshot-compared;
//     going back and editing deletes the stale draft and creates a fresh one)
//     so a retry can NEVER mint a duplicate auction.
//   • Wallet rejection keeps you on step 3 with "Retry listing" — same draft.
//   • A listing signature that LANDS but fails to confirm persists (state +
//     localStorage) and retries the /list confirm only — never re-signs.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import {
  X,
  Loader2,
  CheckCircle2,
  Info,
  ArrowRight,
  ArrowLeft,
  Image as ImageIcon,
  Gem,
  Coins,
  CalendarClock,
  TrendingUp,
  Plus,
  Trash2,
  Wallet,
  Gavel,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { auctionCurrencyGlyph, formatBid } from "@/lib/auctions/format";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { TIERS } from "@/lib/diamonds/tiers";
import type { AuctionCurrency, AuctionKind, LootOddsVM } from "@/lib/auctions/types";
import { ImageDropzone } from "@/components/bagwork/ImageDropzone";
import { LootBox3D } from "@/components/ui/LootBox3D";

// No minimum duration (founder D12, 2026-11-15): the seller picks any
// length, even 20 minutes; anything that doesn't clear unwinds.
const DURATIONS = [
  { label: "20m", s: 20 * 60 },
  { label: "1h", s: 3600 },
  { label: "6h", s: 6 * 3600 },
  { label: "24h", s: 24 * 3600 },
  { label: "3d", s: 3 * 24 * 3600 },
  { label: "7d", s: 7 * 24 * 3600 },
  { label: "14d", s: 14 * 24 * 3600 },
];

const TIER_SWATCHES: { key: "gold" | "blue" | "green" | null; label: string }[] = [
  { key: null, label: "Mystery" },
  { key: "gold", label: "Gold" },
  { key: "blue", label: "Blue" },
  { key: "green", label: "Green" },
];

// SOL floor = the escrow program's compiled MIN_START_LAMPORTS (0.001 SOL,
// D12): the app no longer adds a stricter one of its own.
const MIN_START: Record<AuctionCurrency, number> = { SOL: 0.001, DIAMONDS: 1 };

// SOL auctions are closed until the on-chain escrow flow lands (PR C of
// docs/auction-p0-app-work-2026-11-14.md). The old SOL path was a signed
// memo that moved no money and could not make the seller deliver; it is
// deleted (decision 10). The server refuses SOL with ESCROW_PENDING too.
const SOL_ESCROW_PENDING = true;

const FIELD =
  "h-11 w-full rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-sm text-white placeholder:text-ink-500 transition-colors focus:border-green-400/50 focus:outline-none";
const LABEL = "mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-400";

function readWindowSigner(): { address: string } | null {
  return (globalThis as { __sigmaWalletSigner__?: { address: string } | null }).__sigmaWalletSigner__ ?? null;
}
function shortAddr(a: string) {
  return `${a.slice(0, 4)}…${a.slice(-4)}`;
}
function endsAtDate(durationSecs: number) {
  return new Date(Date.now() + durationSecs * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
// A single pending-listing record so a signature that landed but never
// confirmed survives a modal close / reload — reopening resumes the confirm
// against the SAME draft instead of minting a new one (and re-signing).
const PENDING_KEY = "sigma:auction:pending-list";
type PendingList = { auctionId: string; sentSig: string; needsSignature: boolean; title: string };
function readPending(): PendingList | null {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    return raw ? (JSON.parse(raw) as PendingList) : null;
  } catch {
    return null;
  }
}
function writePending(v: PendingList | null) {
  try {
    if (v) window.localStorage.setItem(PENDING_KEY, JSON.stringify(v));
    else window.localStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
}

type Phase = "creating" | "review" | "signing" | "confirming" | "failed" | "done";
type FailStage = "create" | "sign" | "confirm";

function Stepper({ step }: { step: 1 | 2 | 3 }) {
  return (
    <div className="inline-flex items-center gap-1 rounded-full border border-ink-700 bg-ink-900 p-1">
      {[
        { n: 1 as const, label: "Item" },
        { n: 2 as const, label: "Terms" },
        { n: 3 as const, label: "List" },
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

export function CreateAuctionModal({
  onClose,
  onCreated,
  canLoot = false,
}: {
  onClose: () => void;
  onCreated: () => void;
  /** Platform (founder/admin) — unlocks the loot-box auction type. */
  canLoot?: boolean;
  /** Unused since the memo listing signature was deleted (decision 10);
   *  kept so callers need no change before the escrow listing (PR C). */
  viewerId: string | null;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1 — the item
  const [kind, setKind] = useState<AuctionKind>("NFT");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [glyph, setGlyph] = useState("◆");
  const [tier, setTier] = useState<"gold" | "blue" | "green" | null>(null);
  const [odds, setOdds] = useState<LootOddsVM[]>([{ label: "GOLD 5%", rgb: "251,191,36" }]);

  // Step 2 — terms
  const [currency, setCurrency] = useState<AuctionCurrency>("DIAMONDS");
  const [startPrice, setStartPrice] = useState("");
  const [minIncrement, setMinIncrement] = useState("");
  const [reserve, setReserve] = useState("");
  const [durationSecs, setDurationSecs] = useState(24 * 3600);

  // Step 3 — the listing pipeline
  const [phase, setPhase] = useState<Phase>("review");
  const [failStage, setFailStage] = useState<FailStage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auctionId, setAuctionId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [needsSignature, setNeedsSignature] = useState(true);
  const [sentSig, setSentSig] = useState<string | null>(null);
  const createdRef = useRef(false);

  const { price: solUsd } = useSolUsd();
  const busy = phase === "creating" || phase === "signing" || phase === "confirming";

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

  // NFT auctions priced in diamonds are platform-only until item escrow ships
  // (POST /api/auctions → DIAMONDS_NFT_PLATFORM_ONLY). Offered to everyone,
  // a non-admin seller filled all three steps and was refused at the last
  // (audit F185) — so the option is off for them, with the reason in place.
  const diamondsLocked = kind === "NFT" && !canLoot;
  const solLocked = SOL_ESCROW_PENDING;
  const currencyLocked = (currency === "SOL" && solLocked) || (currency === "DIAMONDS" && diamondsLocked);

  // Loot boxes: force the diamond glyph + no image; NFTs keep the picker.
  useEffect(() => {
    if (kind === "LOOT_BOX") {
      setGlyph("🎁");
      setImageUrl(null);
    }
  }, [kind]);

  // Resume a listing signature that landed but never confirmed (closed the
  // modal / reloaded mid-flight): jump straight to step 3 with the pending
  // draft + sig so the CTA retries the confirm — never a new draft/sign.
  useEffect(() => {
    const pending = readPending();
    if (!pending) return;
    setAuctionId(pending.auctionId);
    setSentSig(pending.sentSig);
    setNeedsSignature(pending.needsSignature);
    setSnapshot("__resumed__"); // any edit → fresh draft via ensureRow
    setStep(3);
    setPhase("review");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── derived ── */
  const startNum = Number(startPrice);
  const incNum = Number(minIncrement);
  const reserveNum = reserve.trim() ? Number(reserve) : null;
  // USD-first (founder 2026-08-23): for SOL auctions the three price
  // fields are typed in DOLLARS and converted to SOL at create time via
  // the live rate (create blocked while it's down). MIN_START stays the
  // native program floor; the typed-dollar floor below mirrors it.
  const min = MIN_START[currency];
  const minTypedLabel =
    currency === "SOL"
      ? solUsd != null
        ? `$${Math.max(1, Math.ceil(MIN_START.SOL * solUsd))}`
        : "$1"
      : `${MIN_START.DIAMONDS.toLocaleString()} diamonds`;
  /** Typed-figure label: dollars keep cents, diamonds stay whole. */
  const fmtTyped = (n: number): string =>
    currency === "SOL"
      ? n.toLocaleString("en-US", { maximumFractionDigits: 2 })
      : formatBid(n, currency);
  /** Typed figure (USD for SOL auctions) → native currency units. */
  const toNative = (n: number): number | null =>
    currency === "SOL" ? (solUsd != null && solUsd > 0 ? n / solUsd : null) : n;
  const startValid =
    Number.isFinite(startNum) &&
    (currency === "SOL"
      ? (toNative(startNum) ?? 0) >= min && startNum >= 1
      : startNum >= min);
  const incValid = Number.isFinite(incNum) && incNum > 0;
  const reserveValid = reserveNum == null || (Number.isFinite(reserveNum) && reserveNum >= startNum);
  const oddsValid = kind === "NFT" || odds.every((o) => o.label.trim() && o.rgb.trim());

  const step1Valid = title.trim().length >= 3 && oddsValid;
  const step2Valid = !currencyLocked && startValid && incValid && reserveValid;


  const glyphOf = currency === "SOL" ? "$" : auctionCurrencyGlyph(currency);

  /* ── odds editor (loot box) ── */
  function setOddRow(i: number, patch: Partial<LootOddsVM>) {
    setOdds((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  /* ── step 3 pipeline (mirror of PostBountyModal) ── */
  function fail(stage: FailStage, message: string) {
    setFailStage(stage);
    setError(message);
    setPhase("failed");
  }

  const finish = useCallback(() => {
    setPhase("done");
    if (!createdRef.current) {
      createdRef.current = true;
      onCreated();
    }
  }, [onCreated]);

  /** Confirm a landed listing signature (NFT) with the server; idempotent. */
  const confirmListing = useCallback(
    async (id: string, signature: string | undefined) => {
      setPhase("confirming");
      try {
        const res = await fetch(`/api/auctions/${id}/list`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(signature ? { signature } : {}),
        });
        const data = await res.json().catch(() => ({}) as Record<string, never>);
        if (!res.ok) {
          // Terminal confirm failures — retrying the confirm can NEVER
          // succeed, so drop the pending signature instead of trapping the
          // modal in an unwinnable retry loop.
          if (data.error === "TX_STALE") {
            // The server rejects listing attestations older than 10 minutes.
            setSentSig(null);
            writePending(null);
            fail("sign", "That listing signature went stale — your draft is saved; retry to sign a fresh one.");
            return;
          }
          if (res.status === 404 || data.error === "NOT_FOUND") {
            // The draft row is gone server-side — nothing left to confirm.
            setSentSig(null);
            setAuctionId(null);
            setSnapshot(null);
            writePending(null);
            fail("create", "This draft no longer exists — go back, review your auction, and list it again.");
            return;
          }
          throw new Error(data.message ?? data.error ?? "Listing could not be confirmed.");
        }
        writePending(null);
        finish();
      } catch (e) {
        fail("confirm", `${e instanceof Error ? e.message : "Confirmation failed."} Your listing signature is on-chain — retrying is safe.`);
      }
    },
    [finish]
  );

  /** List the auction (NFT: sign then confirm; loot box: publish). */
  const list = useCallback(async () => {
    if (!auctionId) return;
    // A signature already landed → only the confirm may be retried.
    if (sentSig) {
      void confirmListing(auctionId, sentSig);
      return;
    }
    if (!needsSignature) {
      // Loot box — platform publish, no wallet.
      void confirmListing(auctionId, undefined);
      return;
    }
    // The memo listing signature is gone (decision 10). A wallet-signed
    // listing returns as the escrow create_auction transaction in PR C.
    fail("sign", "SOL auctions open with on-chain escrow. Not live yet.");
  }, [auctionId, sentSig, needsSignature, confirmListing]);

  /** Entering step 3: ensure the DRAFT row exists for THIS exact payload.
   *  Same payload → reuse; edited payload → delete the stale draft and make a
   *  fresh one. Never duplicates. */
  const ensureRow = useCallback(async () => {
    if (currency === "SOL" && (solUsd == null || solUsd <= 0)) {
      fail("create", "Live price unavailable — try again in a moment.");
      return;
    }
    const payload = {
      kind,
      title: title.trim(),
      description: description.trim() || undefined,
      imageUrl: kind === "NFT" ? imageUrl ?? undefined : undefined,
      glyph,
      tier,
      currency,
      // Typed dollars → native units for SOL auctions (guarded below).
      startPrice: toNative(startNum) ?? 0,
      minIncrement: toNative(incNum) ?? 0,
      reservePrice: reserveNum != null ? toNative(reserveNum) ?? undefined : undefined,
      durationSecs,
      odds: kind === "LOOT_BOX" ? odds : undefined,
    };
    const snap = JSON.stringify(payload);
    if (auctionId && snap === snapshot) {
      setPhase("review");
      return;
    }
    setPhase("creating");
    setError(null);
    try {
      if (auctionId) {
        // The payload changed — discard the stale draft and its pending sig.
        await fetch(`/api/auctions/${auctionId}`, { method: "DELETE" }).catch(() => {
          // Best-effort: a draft that could not be removed is never listed,
          // and the create below reports its own failure.
        });
        setAuctionId(null);
        setSentSig(null);
        writePending(null);
      }
      const res = await fetch("/api/auctions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}) as Record<string, never>);
      if (!res.ok) {
        throw new Error(
          ({
            NOT_SUBSCRIBED: "Creating auctions needs an active subscription.",
            NOT_PLATFORM: "Loot boxes are platform-only drops.",
            DB_NOT_READY: "Auctions aren't provisioned yet.",
          } as Record<string, string>)[data.error as string] ?? data.message ?? data.error ?? "Could not save the auction."
        );
      }
      setAuctionId(data.auctionId);
      setSnapshot(snap);
      setNeedsSignature(!!data.listing?.needsSignature);
      setPhase("review");
    } catch (e) {
      fail("create", e instanceof Error ? e.message : "Could not save the auction.");
    }
  }, [kind, title, description, imageUrl, glyph, tier, currency, startNum, incNum, reserveNum, durationSecs, odds, auctionId, snapshot]);

  function goToList() {
    if (!step2Valid) return;
    setStep(3);
    void ensureRow();
  }

  function retry() {
    if (failStage === "create") void ensureRow();
    else if (failStage === "confirm" && auctionId) void confirmListing(auctionId, sentSig ?? undefined);
    else void list();
  }

  /** Abandon a pending listing entirely: best-effort delete the DRAFT
   *  server-side, clear the persisted pending record, and restart at step 1
   *  — the escape hatch when a landed signature can no longer confirm. */
  function discardPending() {
    if (busy) return;
    if (auctionId) void fetch(`/api/auctions/${auctionId}`, { method: "DELETE" }).catch(() => {
      // Best-effort: the form restarts either way, and a draft left
      // behind is never listed.
    });
    writePending(null);
    setSentSig(null);
    setAuctionId(null);
    setSnapshot(null);
    setNeedsSignature(true);
    setFailStage(null);
    setError(null);
    setPhase("review");
    setStep(1);
  }

  const canFire = phase === "review" && !!auctionId;
  const mediaStyle = tier
    ? { background: TIERS[tier].cardBg }
    : { background: "radial-gradient(circle at 65% 35%, rgba(167,139,250,0.3), transparent 60%), linear-gradient(145deg, #150f2b, #0a0716)" };

  /* ── render ── */
  return (
    <div className="fixed inset-0 z-[120] grid place-items-center px-4 py-6">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => !busy && onClose()} />
      <div className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-ink-700 px-5 py-4">
          {/* Title + ~223px Stepper + close needs ~355px; the mobile modal's
              content box is 303px and the wrapper is overflow-hidden, so at
              375px the ✕ was clipped out of the card entirely. Hide the
              Stepper and let the title truncate below sm. */}
          <h3 className="min-w-0 truncate text-base font-bold uppercase tracking-wide text-white">Create auction</h3>
          {phase !== "done" ? (
            <div className="hidden sm:block">
              <Stepper step={step} />
            </div>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => !busy && onClose()}
            aria-label="Close"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-400 transition hover:bg-ink-700 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {phase === "done" ? (
          <div className="flex flex-col items-center gap-3 px-6 py-9 text-center">
            <CheckCircle2 size={40} className="text-green-400" />
            <p className="text-[15px] font-bold text-white">Auction is live</p>
            <p className="max-w-sm text-[13px] leading-relaxed text-ink-400">
              {title.trim()} is on the board — bids open now and the clock is running. You&apos;ll be notified when it settles.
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
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {step === 1 ? (
                <div className="space-y-4">
                  {/* Auction type */}
                  {canLoot ? (
                    <div>
                      <label className={LABEL}>Auction type</label>
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            { k: "NFT" as const, icon: ImageIcon, label: "NFT auction", sub: "Sell a Solana NFT" },
                            { k: "LOOT_BOX" as const, icon: Gem, label: "Loot box", sub: "Platform mystery drop" },
                          ]
                        ).map((t) => (
                          <button
                            key={t.k}
                            type="button"
                            onClick={() => setKind(t.k)}
                            className={cn(
                              "flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-all duration-150 will-change-transform hover:-translate-y-px",
                              kind === t.k
                                ? "border-green-400/50 bg-green-500/[0.08]"
                                : "border-ink-700 bg-ink-900 hover:bg-ink-850"
                            )}
                          >
                            <t.icon size={16} className={kind === t.k ? "text-green-300" : "text-ink-400"} />
                            <span className="text-[13px] font-bold text-white">{t.label}</span>
                            <span className="text-[11px] text-ink-500">{t.sub}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div>
                    <label className={LABEL}>
                      Title <span className="ml-auto font-mono text-ink-500">{title.length}/80</span>
                    </label>
                    <input
                      autoFocus
                      value={title}
                      onChange={(e) => setTitle(e.target.value.slice(0, 80))}
                      placeholder={kind === "LOOT_BOX" ? "Σ Loot Box — Series 3" : "What are you auctioning?"}
                      className={FIELD}
                    />
                  </div>

                  {kind === "NFT" ? (
                    <>
                      <div>
                        <label className={LABEL}>
                          Cover image <span className="font-normal normal-case tracking-normal text-ink-500">optional · shown on the card</span>
                        </label>
                        <ImageDropzone value={imageUrl} onChange={setImageUrl} />
                      </div>
                      <div>
                        <label className={LABEL}>Card tone</label>
                        <div className="flex gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
                          {TIER_SWATCHES.map((sw) => (
                            <button
                              key={sw.label}
                              type="button"
                              onClick={() => setTier(sw.key)}
                              className={cn(
                                "h-9 flex-1 rounded-xl text-[12.5px] font-bold transition-all duration-150 will-change-transform hover:-translate-y-0.5",
                                tier === sw.key ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]" : "text-ink-400 hover:text-white"
                              )}
                            >
                              {sw.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  ) : (
                    <div>
                      <label className={LABEL}>
                        <Gavel size={12} className="text-green-400" /> Odds table
                      </label>
                      <div className="space-y-1.5">
                        {odds.map((o, i) => (
                          <div key={i} className="flex items-center gap-2">
                            <span
                              className="h-9 w-9 shrink-0 rounded-lg"
                              style={{ background: `rgb(${o.rgb})`, boxShadow: `0 0 10px rgba(${o.rgb},0.5)` }}
                            />
                            <input
                              value={o.label}
                              onChange={(e) => setOddRow(i, { label: e.target.value.slice(0, 24) })}
                              placeholder="GOLD 5%"
                              className="h-9 min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-900 px-3 text-[13px] text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none"
                            />
                            <input
                              value={o.rgb}
                              onChange={(e) => setOddRow(i, { rgb: e.target.value.slice(0, 16) })}
                              placeholder="251,191,36"
                              className="h-9 w-28 shrink-0 rounded-lg border border-ink-700 bg-ink-900 px-2.5 font-mono text-[11px] text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none"
                            />
                            {odds.length > 1 ? (
                              <button
                                type="button"
                                onClick={() => setOdds((r) => r.filter((_, j) => j !== i))}
                                className="shrink-0 text-ink-500 transition hover:text-rose-300"
                                aria-label="Remove"
                              >
                                <Trash2 size={14} />
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                      {odds.length < 6 ? (
                        <button
                          type="button"
                          onClick={() => setOdds((r) => [...r, { label: "", rgb: "74,222,128" }])}
                          className="mt-1.5 inline-flex h-9 items-center gap-1.5 rounded-lg bg-ink-800 px-3 text-[12.5px] font-bold text-ink-200 ring-1 ring-inset ring-white/5 transition hover:bg-ink-700"
                        >
                          <Plus size={14} /> Add tier
                        </button>
                      ) : null}
                      <div className="mt-3 grid place-items-center rounded-xl border border-ink-700 py-4" style={mediaStyle}>
                        <LootBox3D size={72} />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className={LABEL}>
                      Description <span className="font-normal normal-case tracking-normal text-ink-500">optional</span>
                    </label>
                    <textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value.slice(0, 2000))}
                      placeholder="What makes this worth bidding on?"
                      className="h-20 w-full resize-none rounded-xl border border-ink-700 bg-ink-900 px-3.5 py-3 text-sm text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none"
                    />
                  </div>
                </div>
              ) : step === 2 ? (
                <div className="space-y-4">
                  {/* Currency */}
                  <div>
                    <label className={LABEL}>Bid currency</label>
                    <div className="inline-flex w-full gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
                      {(
                        [
                          { c: "SOL" as const, icon: Coins, label: "SOL" },
                          { c: "DIAMONDS" as const, icon: Gem, label: "Diamonds" },
                        ]
                      ).map((o) => {
                        const off = (o.c === "DIAMONDS" && diamondsLocked) || (o.c === "SOL" && solLocked);
                        return (
                          <button
                            key={o.c}
                            type="button"
                            disabled={off}
                            onClick={() => setCurrency(o.c)}
                            className={cn(
                              "inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl text-[13px] font-bold transition-all duration-150 will-change-transform",
                              off
                                ? "cursor-not-allowed text-ink-600"
                                : currency === o.c
                                  ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)] hover:-translate-y-0.5"
                                  : "text-ink-400 hover:-translate-y-0.5 hover:text-white"
                            )}
                          >
                            <o.icon size={14} /> {o.label}
                          </button>
                        );
                      })}
                    </div>
                    {solLocked ? (
                      <p className="mt-1.5 text-[11.5px] leading-snug text-ink-500">
                        {diamondsLocked
                          ? "NFT auctions open with on-chain escrow: the NFT and every bid are held by the auction program until it settles. Not live yet."
                          : "SOL auctions open with on-chain escrow. Not live yet."}
                      </p>
                    ) : null}
                  </div>

                  {/* Start price */}
                  <div>
                    <label className={LABEL}>
                      Starting price
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        value={startPrice}
                        onChange={(e) => setStartPrice(e.target.value)}
                        placeholder={currency === "SOL" ? "150" : "500"}
                        className={cn(FIELD, "flex-1")}
                      />
                      <span className="inline-flex h-11 shrink-0 items-center rounded-xl border border-ink-700 bg-ink-800 px-3 font-mono text-[13px] font-bold text-white">
                        {glyphOf}
                      </span>
                    </div>
                    {startPrice && !startValid ? (
                      <p className="mt-1.5 text-[11.5px] font-semibold text-rose-300">
                        Minimum {minTypedLabel}.
                      </p>
                    ) : null}
                  </div>

                  {/* Min increment */}
                  <div>
                    <label className={LABEL}>
                      <TrendingUp size={12} className="text-green-400" /> Minimum increment
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        value={minIncrement}
                        onChange={(e) => setMinIncrement(e.target.value)}
                        placeholder={currency === "SOL" ? "25" : "100"}
                        className={cn(FIELD, "flex-1")}
                      />
                      <span className="inline-flex h-11 shrink-0 items-center rounded-xl border border-ink-700 bg-ink-800 px-3 font-mono text-[13px] font-bold text-white">
                        {glyphOf}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11.5px] text-ink-500">Each new bid must beat the current top by at least this much.</p>
                  </div>

                  {/* Reserve (optional) */}
                  <div>
                    <label className={LABEL}>
                      Reserve price <span className="font-normal normal-case tracking-normal text-ink-500">optional</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        value={reserve}
                        onChange={(e) => setReserve(e.target.value)}
                        placeholder="No reserve"
                        className={cn(FIELD, "flex-1")}
                      />
                      <span className="inline-flex h-11 shrink-0 items-center rounded-xl border border-ink-700 bg-ink-800 px-3 font-mono text-[13px] font-bold text-white">
                        {glyphOf}
                      </span>
                    </div>
                    {reserve && !reserveValid ? (
                      <p className="mt-1.5 text-[11.5px] font-semibold text-rose-300">The reserve can&apos;t be below the start price.</p>
                    ) : (
                      <p className="mt-1.5 text-[11.5px] text-ink-500">Below the reserve, bids are shown but the item won&apos;t sell.</p>
                    )}
                  </div>

                  {/* Duration */}
                  <div>
                    <label className={LABEL}>
                      <CalendarClock size={12} className="text-green-400" /> Duration
                    </label>
                    <div className="flex gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
                      {DURATIONS.map((d) => (
                        <button
                          key={d.s}
                          type="button"
                          onClick={() => setDurationSecs(d.s)}
                          className={cn(
                            "h-9 flex-1 rounded-xl text-[13px] font-bold transition-all duration-150 will-change-transform hover:-translate-y-0.5",
                            durationSecs === d.s ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]" : "text-ink-400 hover:text-white"
                          )}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1.5 text-[11.5px] text-ink-500">
                      The clock starts when you list. Ends <span className="font-bold text-ink-300">{endsAtDate(durationSecs)}</span> — bids in the final 2 minutes extend it.
                    </p>
                  </div>
                </div>
              ) : (
                /* ── STEP 3 · REVIEW & LIST ── */
                <div className="space-y-4">
                  {phase === "creating" ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-ink-500">
                      <Loader2 size={16} className="animate-spin" /> Saving your auction…
                    </div>
                  ) : (
                    <>
                      {error ? (
                        <div className="flex items-start gap-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3">
                          <Info size={15} className="mt-0.5 shrink-0 text-red-400" />
                          <p className="min-w-0 break-words text-[12px] leading-relaxed text-red-200">{error}</p>
                        </div>
                      ) : null}

                      {/* SOL auctions record bids and nothing else. Told to
                          the SELLER here and to the bidder in BidModal, at the
                          two moments each of them decides. settle.ts moves no
                          lamports for a SOL auction and /[id]/claim only
                          stamps claimedAt — there is no payment path and no
                          way to oblige either side. */}
                      {currency === "SOL" ? (
                        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
                          <Info size={15} className="mt-0.5 shrink-0 text-amber-400" />
                          <p className="min-w-0 break-words text-[12px] leading-relaxed text-amber-200">
                            A SOL auction records signed bids — it does not move
                            funds and does not escrow your item. You&apos;ll need
                            to settle with the winner directly. Diamond auctions
                            do transfer balance automatically.
                          </p>
                        </div>
                      ) : null}

                      {/* Receipt card — WithdrawModal grammar */}
                      <div className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-900/40 divide-y divide-ink-700/70">
                        <div className="flex items-center gap-3 px-4 py-3">
                          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-[22px]" style={mediaStyle}>
                            {kind === "LOOT_BOX" ? "🎁" : glyph}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-[14px] font-bold text-white">{title.trim() || "Untitled"}</div>
                            <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
                              {kind === "LOOT_BOX" ? "Loot box · platform drop" : "NFT auction"}
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 divide-x divide-ink-700/70">
                          <div className="px-4 py-3">
                            <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">Start price</div>
                            <div className="font-mono text-[15px] font-extrabold tabular-nums text-white">
                              {glyphOf} {startValid ? fmtTyped(startNum) : "—"}
                            </div>
                          </div>
                          <div className="px-4 py-3">
                            <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">Min increment</div>
                            <div className="font-mono text-[15px] font-extrabold tabular-nums text-white">
                              {glyphOf} {incValid ? fmtTyped(incNum) : "—"}
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 divide-x divide-ink-700/70">
                          <div className="px-4 py-3">
                            <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">Reserve</div>
                            <div className="text-[13px] font-bold text-white">
                              {reserveNum != null ? `${glyphOf} ${fmtTyped(reserveNum)}` : "None"}
                            </div>
                          </div>
                          <div className="px-4 py-3">
                            <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">Ends</div>
                            <div className="text-[13px] font-bold text-white">{endsAtDate(durationSecs)}</div>
                          </div>
                        </div>
                        {needsSignature ? (
                          <div className="flex items-center gap-2 px-4 py-3">
                            <Wallet size={13} className="shrink-0 text-ink-500" />
                            <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-300">
                              {readWindowSigner()?.address ? shortAddr(readWindowSigner()!.address) : "No wallet connected"}
                            </span>
                          </div>
                        ) : null}
                      </div>

                      {sentSig ? (
                        <p className="text-[11.5px] leading-relaxed text-yellow-100/90">
                          Listing signature already on-chain — only the confirmation is pending. Retrying never re-signs.
                        </p>
                      ) : (
                        <p className="text-[11.5px] leading-relaxed text-ink-500">
                          {needsSignature
                            ? "Your wallet will sign to list — a proof you control the seller wallet (no funds move; you deliver the NFT when it sells). "
                            : "Publishing this platform drop makes it live for bidding immediately. "}
                          Anti-snipe: late bids extend the clock.
                        </p>
                      )}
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
                    {step1Valid ? "Subscriber-only · anti-snipe auctions" : "Add a title" + (kind === "LOOT_BOX" ? " and odds" : "")}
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
                  <button
                    type="button"
                    onClick={goToList}
                    disabled={!step2Valid}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
                  >
                    Review &amp; list <ArrowRight size={15} />
                  </button>
                </>
              ) : (
                <>
                  {!sentSig && (phase === "review" || phase === "failed") ? (
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-bold text-ink-300 transition hover:bg-ink-700 hover:text-white"
                    >
                      <ArrowLeft size={15} /> Back
                    </button>
                  ) : sentSig && (phase === "review" || phase === "failed") ? (
                    // Pending-confirm escape hatch — a stale/orphaned signature
                    // must never trap the modal on step 3 forever.
                    <button
                      type="button"
                      onClick={discardPending}
                      className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-bold text-ink-300 transition hover:bg-ink-700 hover:text-white"
                    >
                      <Trash2 size={14} /> Discard listing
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
                      {failStage === "confirm" ? "Retry confirmation" : failStage === "create" ? "Try again" : "Retry listing"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void list()}
                      disabled={!canFire || busy}
                      className="inline-flex h-10 items-center gap-2 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none"
                    >
                      {busy ? <Loader2 size={15} className="animate-spin" /> : null}
                      {phase === "signing"
                        ? "Approve in your wallet…"
                        : phase === "confirming"
                          ? "Going live…"
                          : phase === "creating"
                            ? "Saving…"
                            : needsSignature
                              ? "List auction"
                              : "Publish drop"}
                    </button>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

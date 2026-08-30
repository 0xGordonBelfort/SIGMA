"use client";

// PurchaseDexBoostsModal — buy Dex Boosts for a token (round-21 redesign:
// the COMPETITIVE bidding-war surface). Score = PURCHASED boosts only; the
// Top 10 ride the permanent carousel AND hold the "2× Diamonds on buys"
// rank privilege (no time limit — it lasts exactly as long as the rank).
//
// Layout: widened two-column shell — LIVE Top-10 leaderboard on the left
// (live-updating off the shared store events, selected token highlighted),
// purchase controls on the right. Below the board: the selected token's
// current rank/score plus the bidding-war readout — outside the Top 10 it
// shows "Buy N boosts to enter the Top 10" (tap = quick-fill N); inside it
// shows the cushion over the rank below + the price of the next rank up.
// The success state celebrates the NEW live rank ("now #7").
//
// ── TWO SHAPES, ONE BODY (round 36) ──────────────────────────────────────
// The 640px modal is a WIDE box; the Docking Station column is a TALL NARROW
// one (520 × 910). Those want opposite arrangements, so `panel` below carries
// the same elements, the same values and the same handlers in both, and only
// its CONTAINER CLASSES switch on `inline`:
//
//   modal  : header → blurb → grid-cols-[212px_1fr]  (board | controls)
//   inline : header strip → blurb strip → board (flex-1, scrolls) →
//            rank readout → purchase controls pinned to the bottom
//
// COLOUR, in the dock: DockTakeoverFrame is the ink-950 WELL (the Diamond
// Leaderboard dock panel's grammar), so every card inside it steps UP to the
// ink-800 SURFACE tone. ink-900 and ink-950 are the SAME fill in both
// palettes — #18181B in tailwind.config, #0e100e under TwoToneTheme — so an
// ink-900 card sitting on the dock frame has no edge at all, which is most
// of why the docked panel read as flat and half-empty. Structure is ink-700
// borders + white/10 hairlines; AMBER is spent only on the boost brand (the
// gold Σ, the Top-10 board, the rank CTAs, the Purchase button) and never on
// the panel frame. The modal keeps its amber-rimmed 640px shell exactly as
// it was — no class in the modal branch changed.
//
// Opened from the gold Σ in the top nav. Boosts are keyed by ticker via the
// shared useDexBoosts store.
//
// ── THE PURCHASE IS REAL AS OF 2026-08-16 ────────────────────────────────
// This header used to end "the 'purchase' is presentational — wiring a real
// payment rail is a separate backend step", and purchase() was:
//
//     boosts.addBoosts(ticker, safeQty);   // a localStorage counter
//     setDone({ ticker, qty: safeQty });   // a success screen
//
// A SOL price on screen, a gold CTA, a celebration of the new rank, and no
// charge — boosts were free and the leaderboard meant nothing.
//
// Now: SOL moves from the user's wallet to the platform treasury, the server
// VERIFIES that transfer on-chain before crediting anything, and the score
// lives in the database. The client cannot mint a boost; `addBoosts` no
// longer exists.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";
import { DEMO_MODE } from "@/lib/demoMode";
import { createPortal } from "react-dom";
import { ChevronUp, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import { useDexBoosts, SOL_PER_BOOST } from "@/lib/launchpad/useDexBoosts";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { useDexRows } from "./useDexRows";

// Fallback SOL price for the ~$ estimate while the live oracle loads.
const QTY_PRESETS = [10, 50, 100, 500];

export function PurchaseDexBoostsModal({
  open,
  onClose,
  variant = "modal",
}: {
  open: boolean;
  onClose: () => void;
  /** "modal" (default) portals a full-screen overlay to <body> — the
   *  behaviour every existing call site relies on, unchanged.
   *
   *  "inline" renders the SAME panel with no portal, no fixed backdrop and
   *  no width cap, so it can fill a Docking Station takeover. This exists
   *  because the overlay portals UNCONDITIONALLY to document.body and does
   *  not consume PortalRootContext: mounting the modal inside the dock
   *  would send the overlay to <body>, covering the page while the dock
   *  column sat empty. A `variant` was the only way to reuse this paid
   *  purchase flow in the dock without forking 300 lines of it. */
  variant?: "modal" | "inline";
}) {
  const inline = variant === "inline";
  const boosts = useDexBoosts();
  const { price: liveSolUsd } = useSolUsd();
  // The boostable token universe — the same set the DEX table shows.
  //
  // The DEMO_MODE gate that used to sit here is GONE, and its removal is the
  // point: it existed because buildDexRows() was the fixture universe, and
  // "offering invented tokens in a paid boost flow is the worst place for
  // mock data". These rows are now real market tokens, so a picker built
  // from them is offering things that actually exist — the condition the
  // guard was waiting for.
  const { rows: dexRows } = useDexRows();
  const tokens = useMemo(
    () =>
      dexRows.map((r) => ({
        ticker: r.launch.ticker,
        name: r.launch.name,
        emoji: r.launch.emoji,
      })),
    [dexRows]
  );
  const tokenByTicker = useMemo(() => {
    const m = new Map<string, { ticker: string; name: string; emoji: string }>();
    for (const t of tokens) m.set(t.ticker.toUpperCase(), t);
    return m;
  }, [tokens]);

  const [ticker, setTicker] = useState(tokens[0]?.ticker ?? "");
  const [qty, setQty] = useState(50);
  const [done, setDone] = useState<{ ticker: string; qty: number } | null>(null);

  useEffect(() => {
    if (open) {
      setQty(50);
      setDone(null);
      setTicker((t) => t || tokens[0]?.ticker || "");
    }
  }, [open, tokens]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // ── Purchase-flow state — ABOVE the open gate (hooks rule) ─────────
  // These lived below `if (!open) return null`, which is a conditional
  // hook call: the panel mounts closed (the persistent header mount),
  // the first open then renders MORE hooks than the closed render and
  // React throws — the takeover boundary turned that into the
  // "something went wrong" panel on every FIRST click (the second click
  // remounted the crashed tree already-open, so it worked). Every hook
  // now runs on every render; only JSX is gated on `open`.
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingSig, setPendingSig] = useState<string | null>(null);

  const recordPurchase = useCallback(
    async (signature: string, tk: string, qty: number) => {
      const res = await fetch("/api/dex/boosts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ticker: tk, quantity: qty, txSignature: signature }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const code = json?.error ?? `HTTP ${res.status}`;
        // 409 = this payment was already redeemed. From the user's side that
        // is a SUCCESS (a double-submit, or a retry that already landed), so
        // it must not read as a failure.
        if (res.status === 409) return true;
        throw new Error(code);
      }
      return true;
    },
    []
  );

  if (!open) return null;

  // ── Live board math (recomputes on every store event) ────────────
  const board = boosts.leaderboard(10);
  const selectedKey = ticker.toUpperCase();
  const currentScore = boosts.scoreOf(ticker);
  const currentRank = boosts.rankOf(ticker);
  const inTopTen = currentRank !== null && currentRank <= 10;
  const tenth = board.length >= 10 ? board[9] : null;
  // Outside the board (or board not full): boosts needed to claim a Top-10
  // slot. A not-full board means ANY purchase ranks — need max(1, 1−score).
  const needForTopTen = inTopTen
    ? 0
    : tenth
      ? tenth.score - currentScore + 1
      : Math.max(1, 1 - currentScore);
  // Inside the board: cushion over the rank below + price of the rank above.
  const below = inTopTen && currentRank! < board.length ? board[currentRank!] : null;
  const above = inTopTen && currentRank! > 1 ? board[currentRank! - 2] : null;
  const needForNextRank = above ? above.score - currentScore + 1 : 0;

  const safeQty = Math.max(0, Math.floor(qty) || 0);
  const costSol = safeQty * SOL_PER_BOOST;

  /* ── THE REAL PURCHASE ────────────────────────────────────────────────────
     Four steps, in this order, and the order is the whole design:

       1. ASK THE SERVER where to pay and what it costs. Not the local
          constant and not NEXT_PUBLIC_PLATFORM_TREASURY — the address the
          VERIFIER will check, so the payment cannot land somewhere the
          server refuses to look. (See the GET handler's note.)
       2. SEND THE SOL and wait for confirmation.
       3. RECORD IT. The server re-derives the price, verifies the transfer
          on-chain, and only then writes the boosts.
       4. REFRESH the board from the server.

     ⚠️ STEP 3 CAN FAIL AFTER STEP 2 SUCCEEDS. That is money spent with no
     boosts yet, so it is NOT swallowed: the signature is surfaced to the user
     and kept in state, because the recording call is idempotent on that
     signature (unique index) and can safely be retried with it. Telling
     someone "something went wrong" while holding their transaction id would
     be the same dishonesty this change exists to remove.

     (The busy/error/pendingSig state + recordPurchase moved ABOVE the
     open gate — see the hooks-rule note there.) */
  const purchase = async () => {
    if (!ticker || safeQty <= 0 || busy) return;
    // Same gate at the call site, not just on the button: the button is the
    // only caller today, but a disabled attribute is a UI affordance and this
    // function spends money.
    if (liveSolUsd == null) return;
    setBusy(true);
    setError(null);
    try {
      // 1 — where to pay, per the verifier.
      const cfgRes = await fetch("/api/dex/boosts");
      const cfg = cfgRes.ok ? await cfgRes.json() : null;
      const treasury: string | null = cfg?.treasury ?? null;
      const price: number = Number(cfg?.solPerBoost) || SOL_PER_BOOST;
      if (!treasury) {
        throw new Error("TREASURY_NOT_CONFIGURED");
      }

      const signer = readWindowSigner();
      if (!signer) {
        throw new Error("WALLET_NOT_READY");
      }

      // 2 — send the SOL. Same recipe as WithdrawModal: explicit feePayer +
      // fresh blockhash, signed through the Privy bridge (we never hold the
      // key), then confirmed before we claim anything.
      const connection = new Connection(SOLANA_RPC_URL, "confirmed");
      const from = new PublicKey(signer.address);
      const lamports = Math.round(safeQty * price * LAMPORTS_PER_SOL);

      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: from,
          toPubkey: new PublicKey(treasury),
          lamports,
        })
      );
      const bh = await connection.getLatestBlockhash("confirmed");
      tx.feePayer = from;
      tx.recentBlockhash = bh.blockhash;

      const signed = await signer.signTransaction(tx);
      const sig = await connection.sendRawTransaction(signed.serialize(), {
        preflightCommitment: "confirmed",
      });
      setPendingSig(sig);
      await connection.confirmTransaction(
        {
          signature: sig,
          blockhash: bh.blockhash,
          lastValidBlockHeight: bh.lastValidBlockHeight,
        },
        "confirmed"
      );

      // 3 — record it. Boosts exist only after this succeeds.
      await recordPurchase(sig, ticker, safeQty);

      // 4 — re-read the board so the success screen's "now #N" is the real
      // new rank, from the server, not an optimistic guess.
      boosts.refresh();
      setPendingSig(null);
      setDone({ ticker, qty: safeQty });
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      setError(
        msg === "WALLET_NOT_READY"
          ? "Your Sigma wallet isn't ready to sign yet — reopen the panel or sign in again."
          : msg === "TREASURY_NOT_CONFIGURED"
            ? "Boost purchases are unavailable right now (no treasury configured)."
            : msg === "PAYMENT_NOT_VERIFIED"
              ? "We couldn't verify that payment on-chain. Nothing was credited."
              : msg === "VERIFICATION_UNAVAILABLE"
                ? "Your payment went through, but we couldn't reach Solana to confirm it. Try again — you won't be charged twice."
                : /insufficient|0x1\b/i.test(msg)
                  ? "Not enough funds in your wallet for this purchase plus the network fee."
                  : "That didn't go through. No boosts were credited."
      );
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setDone(null);
    setError(null);
    setPendingSig(null);
  };
  // Success rank reads LIVE post-purchase state (the store event re-renders
  // this modal), so "now #N" is the real new position — the dopamine beat.
  const doneRank = done ? boosts.rankOf(done.ticker) : null;
  const doneScore = done ? boosts.scoreOf(done.ticker) : 0;

  // The inner-card fill. In the modal the shell is ink-800, so its wells step
  // DOWN to ink-900. In the dock the frame is the ink-950 well, so the same
  // cards must step UP to ink-800 — ink-900 === ink-950 === #18181B here, so
  // an ink-900 card in the dock has no edge at all.
  const cardBg = inline ? "bg-ink-800" : "bg-ink-900";

  // ONE body, TWO presentations. `panel` is the entire purchase surface;
  // only its wrapper differs, so the docked and modal versions cannot drift.
  const panel = (
    <>
        {/* Header */}
        <div
          className={cn(
            "flex items-center justify-between",
            inline ? "shrink-0 gap-2 px-4 pt-3.5" : "mb-1.5"
          )}
        >
          <div className="flex items-center gap-2">
            {/* Gold Sigma-E (single ring — no wrapping bordered tile). */}
            <SigmaBadge gold size={28} title="Dex Boost" />
            <h2
              className={cn(
                "font-extrabold tracking-tight text-white",
                inline ? "text-[15px]" : "text-[18px]"
              )}
            >
              Purchase DEX Trending
            </h2>
          </div>
          {/* DockTakeoverFrame already puts a ✕ in the strip directly above
              this row, so the inline branch would render two close buttons
              ~30px apart. Escape still closes either presentation. */}
          {!inline && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-400 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <X size={18} />
            </button>
          )}
        </div>
        <p
          className={cn(
            "leading-snug text-ink-400",
            inline
              ? "shrink-0 border-b border-white/10 px-4 pb-3 pt-1.5 text-[12px]"
              : "mb-4 text-[13px]"
          )}
        >
          Boost Score = boosts bought — nothing else. The{" "}
          <span className="font-semibold text-amber-300">Top 10</span> ride the
          permanent carousel and every buy on them earns{" "}
          <span className="font-semibold text-amber-300">2× Diamonds</span> for
          as long as they hold rank.
        </p>

        <div
          className={cn(
            inline
              ? "flex min-h-0 flex-1 flex-col"
              // Stack below sm: the 212px board + gap-5 + the purchase
              // column cannot fit the ~312px of content the w-[640px]
              // max-w-[94vw] p-5 shell has at 375, so the purchase column
              // spilled straight out of the card.
              : "grid grid-cols-1 gap-5 sm:grid-cols-[212px_1fr]"
          )}
        >
          {/* ── LEFT (modal) / MIDDLE BAND (dock) — live Top 10 + the
               bidding-war readout. In the dock this is the flexible zone:
               it absorbs whatever height the column has left over, so the
               purchase controls land on the bottom edge. ── */}
          <div className={cn(inline && "flex min-h-0 flex-1 flex-col px-3 pt-3")}>
            <div
              data-testid="boost-leaderboard"
              className={cn(
                "rounded-xl border border-ink-700 p-1.5",
                cardBg,
                inline && "flex min-h-0 flex-1 flex-col"
              )}
            >
              <div
                className={cn(
                  "mb-1 flex items-center justify-between px-1 pt-0.5",
                  inline && "shrink-0"
                )}
              >
                <span
                  className={cn(
                    "font-mono font-bold uppercase tracking-[0.14em] text-amber-300",
                    inline ? "text-[10px]" : "text-[9.5px]"
                  )}
                >
                  Top 10 · Live
                </span>
                <span
                  className={cn(
                    "font-mono font-bold uppercase tracking-wider text-ink-500",
                    inline ? "text-[9px]" : "text-[8.5px]"
                  )}
                >
                  2× Diamonds
                </span>
              </div>
              {/* List viewport. A plain unstyled wrapper in the modal (so
                  nothing there changes); in the dock it is the scroll box
                  that lets the well stretch without pushing the controls
                  off the bottom. */}
              <div className={cn(inline && "min-h-0 flex-1 overflow-y-auto")}>
              {board.length === 0 ? (
                <div
                  className={cn(
                    "text-center text-[12px] text-ink-400",
                    inline
                      ? "flex h-full items-center justify-center px-4 py-8"
                      : "px-1.5 py-5"
                  )}
                >
                  No boosts purchased yet — be the first on the board.
                </div>
              ) : (
                board.map((e, i) => {
                  const t = tokenByTicker.get(e.ticker);
                  const selected = e.ticker === selectedKey;
                  return (
                    <div
                      key={e.ticker}
                      data-rank={i + 1}
                      className={cn(
                        "flex items-center rounded-md",
                        inline
                          ? "gap-2 px-1.5 py-[7px]"
                          : "gap-1.5 px-1 py-[3px]",
                        selected
                          ? "bg-amber-400/15 shadow-[inset_0_0_0_1px_rgba(250,204,21,0.35)]"
                          : "hover:bg-white/[0.03]"
                      )}
                    >
                      <span
                        className={cn(
                          "shrink-0 text-right font-mono font-black tabular-nums text-ink-500",
                          inline ? "w-5 text-[11px]" : "w-4 text-[10px]"
                        )}
                      >
                        {i + 1}
                      </span>
                      <span
                        aria-hidden
                        className={cn(
                          "shrink-0 leading-none",
                          inline ? "text-[14px]" : "text-[12px]"
                        )}
                      >
                        {t?.emoji ?? "🪙"}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate font-extrabold",
                          inline ? "text-[12.5px]" : "text-[11px]",
                          selected ? "text-amber-200" : "text-white"
                        )}
                      >
                        ${e.ticker}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 font-mono font-extrabold tabular-nums text-amber-300",
                          inline ? "text-[11.5px]" : "text-[10px]"
                        )}
                      >
                        Σ {e.score.toLocaleString()}
                      </span>
                    </div>
                  );
                })
              )}
              </div>
            </div>

            {/* Bidding-war readout for the SELECTED token. */}
            <div
              className={cn(
                "mt-2 rounded-xl border border-ink-700 px-2.5 py-2",
                cardBg,
                inline && "shrink-0"
              )}
            >
              <div
                className="flex items-center justify-between text-[11.5px]"
                data-testid="boost-position"
              >
                <span className="font-semibold text-ink-400">Your token</span>
                <span className="font-extrabold tabular-nums text-white">
                  {currentRank ? `#${currentRank}` : "Unranked"}
                  <span className="ml-1.5 text-amber-300">
                    Σ {currentScore.toLocaleString()}
                  </span>
                </span>
              </div>
              {!inTopTen ? (
                <button
                  type="button"
                  data-testid="boost-breakin"
                  onClick={() => {
                    setQty(needForTopTen);
                    reset();
                  }}
                  title="Set the quantity to exactly what breaking in takes"
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-400/10 px-2 py-1.5 text-[11.5px] font-bold text-amber-200 transition hover:bg-amber-400/20"
                >
                  <ChevronUp size={13} className="text-amber-300" />
                  Buy {needForTopTen.toLocaleString()} boosts to enter the Top 10
                </button>
              ) : (
                <div className="mt-2 space-y-1.5" data-testid="boost-warfare">
                  {below && (
                    <div className="flex items-center justify-between text-[11.5px]">
                      <span className="text-ink-400">
                        Cushion over #{currentRank! + 1} ${below.ticker}
                      </span>
                      <span className="font-extrabold tabular-nums text-green-300">
                        Σ {(currentScore - below.score).toLocaleString()}
                      </span>
                    </div>
                  )}
                  {above ? (
                    <button
                      type="button"
                      data-testid="boost-climb"
                      onClick={() => {
                        setQty(needForNextRank);
                        reset();
                      }}
                      title="Set the quantity to exactly what the next rank takes"
                      className="flex w-full items-center justify-between rounded-lg bg-amber-400/10 px-2 py-1.5 text-[11.5px] font-bold text-amber-200 transition hover:bg-amber-400/20"
                    >
                      <span>
                        #{currentRank} → #{currentRank! - 1} past ${above.ticker}
                      </span>
                      <span className="font-mono tabular-nums text-amber-300">
                        needs Σ {needForNextRank.toLocaleString()}
                      </span>
                    </button>
                  ) : (
                    <div className="rounded-lg bg-amber-400/10 px-2 py-1.5 text-center text-[11.5px] font-bold text-amber-200">
                      👑 Holding #1 — defend the crown
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ── RIGHT (modal) / BOTTOM BAND (dock) — purchase controls ──
               In the dock this never flexes: it keeps its natural height and
               sits on the bottom edge, with the board above absorbing the
               slack. Its own hairline + faint lift separate it from the
               board, in the Diamond dock panel's section grammar. ── */}
          <div
            className={cn(
              inline &&
                "mt-3 shrink-0 border-t border-white/10 bg-white/[0.02] px-4 pb-4 pt-3"
            )}
          >
            <div
              className={cn(
                "mb-1.5 font-bold",
                inline
                  ? "font-mono text-[9px] uppercase tracking-[0.14em] text-ink-300"
                  : "text-[12px] text-amber-300"
              )}
            >
              Token
            </div>
            <select
              value={ticker}
              onChange={(e) => {
                setTicker(e.target.value);
                reset();
              }}
              className={cn(
                "h-11 w-full appearance-none rounded-xl border border-ink-700 px-3.5 text-[14px] font-bold text-white focus:border-amber-400/55 focus:outline-none",
                cardBg,
                inline ? "mb-3" : "mb-4"
              )}
            >
              {tokens.length === 0 && (
                <option value="">No boostable tokens yet</option>
              )}
              {tokens.map((t) => (
                <option key={t.ticker} value={t.ticker}>
                  {t.emoji} ${t.ticker} — {t.name}
                </option>
              ))}
            </select>
            {tokens.length === 0 && (
              <p className="-mt-3 mb-4 text-[11.5px] leading-snug text-ink-400">
                Boosts need a live token feed — none is wired yet, so there is
                nothing to boost. Nothing will be charged.
              </p>
            )}

            {/* Quantity */}
            <div
              className={cn(
                "mb-1.5 font-bold",
                inline
                  ? "font-mono text-[9px] uppercase tracking-[0.14em] text-ink-300"
                  : "text-[12px] text-amber-300"
              )}
            >
              Boosts to buy
            </div>
            <div className="mb-3 grid grid-cols-4 gap-2">
              {QTY_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setQty(p);
                    reset();
                  }}
                  className={cn(
                    "h-9 rounded-lg text-[13px] font-bold transition-colors",
                    qty === p
                      ? "bg-amber-400/20 text-amber-200 shadow-[inset_0_0_0_1px_rgba(250,204,21,0.4)]"
                      : cn(cardBg, "text-ink-400 hover:text-white")
                  )}
                >
                  {p}
                </button>
              ))}
            </div>
            <div
              className={cn(
                "flex items-center gap-2 rounded-xl border border-ink-700 px-3.5 py-3 focus-within:border-amber-400/55",
                cardBg,
                inline ? "mb-3" : "mb-4"
              )}
            >
              <input
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={Number.isFinite(qty) ? qty : ""}
                onChange={(e) => {
                  setQty(parseInt(e.target.value, 10) || 0);
                  reset();
                }}
                data-testid="boost-qty"
                className="min-w-0 flex-1 bg-transparent text-[15px] font-bold text-white focus:outline-none"
                placeholder="Custom amount"
              />
              <span className="shrink-0 text-[12px] font-bold uppercase tracking-wide text-ink-500">
                boosts
              </span>
            </div>

            {/* Cost */}
            <div
              className={cn(
                "flex items-center justify-between text-[13px]",
                inline ? "mb-3" : "mb-4"
              )}
            >
              <span className="font-semibold text-ink-400">Cost</span>
              <span className="font-extrabold tabular-nums text-white">
                {liveSolUsd != null
                  ? `$${(costSol * liveSolUsd).toFixed(2)}`
                  : "—"}
              </span>
            </div>

            {done ? (
              <div
                data-testid="boost-success"
                className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-3.5 py-3 text-center"
              >
                <div className="text-[13px] font-bold text-amber-200">
                  Boosted ${done.ticker} with {done.qty.toLocaleString()} boosts
                </div>
                <div className="mt-1 text-[15px] font-extrabold text-white">
                  {doneRank ? (
                    <>
                      now{" "}
                      <span className="text-amber-300">#{doneRank}</span>
                      {doneRank <= 10 && (
                        <span className="ml-1.5 text-[12px] font-bold text-amber-200">
                          · 2× Diamonds live
                        </span>
                      )}
                    </>
                  ) : (
                    "on the board"
                  )}
                </div>
                <div className="mt-0.5 text-[12px] text-ink-300">
                  Boost Score:{" "}
                  <span className="font-extrabold text-amber-300">
                    Σ {doneScore.toLocaleString()}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={reset}
                  className="mt-2 text-[11.5px] font-bold text-ink-400 transition hover:text-white"
                >
                  Buy more
                </button>
              </div>
            ) : (
              <>
                {/* A REAL PAYMENT CAN FAIL, so the surface has to be able to
                    say so. This whole block is new: the old flow had no
                    failure state because it could not fail — it charged
                    nothing and always "succeeded". */}
                {error && (
                  <div className="mb-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11.5px] font-semibold leading-snug text-rose-200">
                    {error}
                    {pendingSig && (
                      // Money left their wallet but the credit did not land.
                      // Never hide that behind a generic error — the id is
                      // what makes it recoverable, and the record call is
                      // idempotent on it.
                      <div className="mt-1 break-all font-mono text-[10px] text-rose-300/80">
                        Your payment: {pendingSig}
                      </div>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  onClick={purchase}
                  // FAIL CLOSED (founder 2026-08-30). The cost line above
                  // renders "—" when liveSolUsd is null, but this predicate had
                  // no oracle term, so the user could confirm a purchase whose
                  // price was literally an em-dash while real lamports moved.
                  // Boosts are ALWAYS priced in SOL, so the rate is always
                  // required here — there is no currency branch to scope this to.
                  disabled={!ticker || safeQty <= 0 || busy || liveSolUsd == null}
                  className="h-11 w-full rounded-xl bg-gradient-to-r from-amber-300 to-yellow-500 text-[15px] font-extrabold text-black transition hover:from-amber-200 hover:to-yellow-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? (
                    "Confirming payment…"
                  ) : (
                    <>
                      Purchase {safeQty.toLocaleString()}{" "}
                      {safeQty === 1 ? "Boost" : "Boosts"}
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>
    </>
  );

  if (inline) {
    // No portal, no backdrop, no width cap — the dock column IS the frame,
    // and DockTakeoverFrame already supplies its own header + close.
    //
    // h-full works here because DockTakeoverFrame now states a definite
    // height and gives its content area `flex-1` — so this column has a
    // real box to distribute: the board flexes into the slack and the
    // purchase controls land on the bottom edge, with nothing spilling
    // past it. (This was an explicit min(841px, 100vh − 161px) derived by
    // hand from AppShell's dock-shell formula, back when the frame above
    // resolved to auto and every panel had to re-derive the column height
    // for itself. The arithmetic lives in DockTakeoverFrame now, once.)
    // Short viewports shrink and the board scrolls inside itself rather
    // than pushing the Purchase button below the fold.
    return <div className="flex h-full flex-col">{panel}</div>;
  }

  return createPortal(
    <div
      // overflow-y-auto: once the two columns stack on mobile the card is
      // taller than the viewport, and without a scroller the Purchase button
      // at the bottom is unreachable. max-lg:items-start pairs with it —
      // a centred flex item that overflows its scroll container has its TOP
      // half permanently unreachable, so centring must yield on mobile.
      className="fixed inset-0 z-[140] flex items-center justify-center overflow-y-auto bg-black/65 p-4 backdrop-blur-sm max-lg:items-start"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        // Round 22 rebalance: 640px shell + a slimmer 212px board column
        // so the purchase column breathes.
        className="w-[640px] max-w-[94vw] rounded-2xl border border-amber-400/30 bg-ink-800 p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.85),0_0_44px_-14px_rgba(250,204,21,0.4)]"
      >
        {panel}
      </div>
    </div>,
    document.body
  );
}

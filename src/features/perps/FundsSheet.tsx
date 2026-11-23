"use client";
// Deposit and Withdraw for a tester's own TEST-network account: one sheet,
// centred over the page like the order book's expand modal (OrderBook.tsx
// BookModal) and built from the same pieces — COLUMN_CARD, SECTION_TITLE,
// the pill track, COLUMN_INPUT, Place Order's green. No new styling.
// Dollar figures only, no token names (the display fiction). Opened from the
// account menu's Deposit · Withdraw row and from the ticket's "Deposit" slot.
// The money moves through the narrow wallet bridges (hl/withdraw.ts,
// hl/deposit.ts), each with the wallet's confirmation modal on.
// Deposit has two sources: "From a wallet" (send dollars to the tester's own
// address on the deposit's source chain, then Deposit) and "Apple Pay / Card"
// (hl/onramp.ts: the card on-ramp into that same wallet - mainnet only, so it
// sits disabled while config.ts pins the test network). On the test network
// the deposit side also links the venue's faucet ("Get test funds").
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { MICRO, PILL_OFF } from "@/features/max-ai/tokens";
import { COLUMN_CARD, PLACE_ORDER_GREEN } from "./columnTheme";
import { COLUMN_INPUT, COLUMN_PILL_ON, COLUMN_PILL_TRACK, FOCUS_RING, SECTION_TITLE, keepTabInside } from "./SidebarSection";
import { CIRCLE_TESTNET_FAUCET_URL, PERPS_NETWORK } from "./config";
import { CCTP_ROUTES, MIN_DEPOSIT_USD, depositBlocker, depositMaxFee, usdToUnits } from "./hl/deposit";
import { onrampAvailable } from "./hl/onramp";
import { WITHDRAW_FEE_USD, canonicalUsd } from "./hl/withdraw";
import type { DepositQuote, Testnet } from "./useTestnet";

export type FundsMode = "deposit" | "withdraw";
type DepositSource = "wallet" | "card";

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const usdUnits = (u: bigint) => usd(Number(u) / 1e6);
/** Server and venue messages can name the venue; user-facing copy must not. */
const withoutVenueName = (text: string) =>
  text.replace(/\bHyperliquid\s+testnet\b/gi, "the test network").replace(/\bHyperliquid\b/gi, "the venue");

export function FundsSheet({
  testnet,
  mode: initialMode,
  onClose,
}: {
  testnet: Testnet;
  mode: FundsMode;
  onClose: () => void;
}) {
  const funds = testnet.tester?.funds ?? null;
  const address = testnet.tester?.address ?? null;
  const withdrawable = testnet.state.account?.withdrawable ?? null;
  const [mode, setMode] = useState<FundsMode>(initialMode);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [quote, setQuote] = useState<DepositQuote | null>(null);
  const [quoteFailed, setQuoteFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [source, setSource] = useState<DepositSource>("wallet");
  const cardOpen = onrampAvailable();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const amountId = useId();
  const pressBeganOnScrim = useRef(false);
  const route = CCTP_ROUTES[PERPS_NETWORK];
  const byCard = mode === "deposit" && source === "card" && cardOpen;

  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  // While money is moving the wallet's confirmation modal is on top: the
  // sheet leaves the keyboard to it (no Escape-to-close, no Tab trap).
  const busyRef = useRef(false);
  busyRef.current = busy;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busyRef.current) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      keepTabInside(e, panelRef.current);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // The wallet's dollars and test gas on the source chain, and the fee: read
  // when the deposit side opens and after each deposit.
  const loadQuote = useCallback(async () => {
    if (!funds) return;
    try {
      setQuote(await funds.readDeposit());
      setQuoteFailed(false);
    } catch {
      setQuoteFailed(true);
    }
  }, [funds]);
  useEffect(() => {
    if (mode === "deposit") void loadQuote();
  }, [mode, loadQuote]);
  // A failed read retries on its own every few seconds.
  useEffect(() => {
    if (mode !== "deposit" || !quoteFailed) return;
    const t = window.setInterval(() => void loadQuote(), 5000);
    return () => window.clearInterval(t);
  }, [mode, quoteFailed, loadQuote]);

  const switchMode = (m: FundsMode) => {
    setMode(m);
    setAmount("");
    setResult(null);
  };
  const switchSource = (src: DepositSource) => {
    setSource(src);
    setResult(null);
  };

  // ── figures ──────────────────────────────────────────────────────────────
  let fee: string | null = null;
  let receive: string | null = null;
  let blocker: string | null = null;
  if (mode === "withdraw") {
    const c = canonicalUsd(amount);
    const n = c === null ? null : Number(c);
    fee = usd(WITHDRAW_FEE_USD);
    receive = n !== null && n > WITHDRAW_FEE_USD ? usd(n - WITHDRAW_FEE_USD) : null;
    if (amount && c === null) blocker = "Enter a dollar amount.";
    else if (n !== null && n <= WITHDRAW_FEE_USD) blocker = `Enter more than the ${usd(WITHDRAW_FEE_USD)} fee.`;
    else if (n !== null && withdrawable !== null && n > withdrawable) blocker = `You can withdraw up to ${usd(withdrawable)}.`;
  } else if (byCard) {
    const units = amount ? usdToUnits(amount) : null;
    if (amount && units === null) blocker = "Enter a dollar amount.";
    else if (units !== null && units < BigInt(MIN_DEPOSIT_USD) * 1_000_000n) blocker = `The smallest amount is $${MIN_DEPOSIT_USD}.`;
  } else {
    const units = amount ? usdToUnits(amount) : null;
    // The fee shown is the maxFee this amount signs (forwarding + protocol);
    // the same figure goes to the bridge, which refuses if it has gone up.
    let maxFee: bigint | null = null;
    if (quote) {
      try {
        maxFee = depositMaxFee(units ?? 0n, quote.fee);
      } catch {
        maxFee = null;
      }
      fee = maxFee !== null ? usdUnits(maxFee) : null;
      receive = units !== null && maxFee !== null && units > maxFee ? usdUnits(units - maxFee) : null;
    }
    if (quoteFailed) blocker = "Couldn't load the deposit details. Retrying.";
    else if (amount && units === null) blocker = "Enter a dollar amount.";
    else if (quote && maxFee === null) blocker = "The fee is above its ceiling.";
    else if (quote) blocker = depositBlocker(units, quote.fee, quote, quote.sponsored);
  }
  const ready =
    !!funds &&
    !busy &&
    !blocker &&
    amount !== "" &&
    (mode === "withdraw"
      ? canonicalUsd(amount) !== null
      : byCard
        ? usdToUnits(amount) !== null
        : quote !== null && usdToUnits(amount) !== null);

  const submit = async () => {
    if (!funds || !ready) return;
    let r: { ok: boolean; error?: string };
    const viaCard = byCard;
    if (mode === "withdraw") {
      setBusy(true);
      setResult(null);
      r = await funds.withdraw(canonicalUsd(amount) as string);
    } else if (viaCard) {
      setBusy(true);
      setResult(null);
      r = await funds.buyWithCard(amount.trim());
    } else {
      const units = usdToUnits(amount);
      if (units === null || !quote) return;
      let shown: bigint;
      try {
        shown = depositMaxFee(units, quote.fee);
      } catch {
        return;
      }
      setBusy(true);
      setResult(null);
      r = await funds.deposit(amount.trim(), shown);
    }
    setBusy(false);
    if (mode === "deposit") void loadQuote();
    if (r.ok && viaCard) {
      // The dollars land in the wallet; Deposit moves them in from there.
      setSource("wallet");
      setAmount("");
      setResult({ ok: true, text: "Purchase sent to your wallet. Deposit it once it lands." });
    } else if (r.ok) {
      setAmount("");
      setResult({
        ok: true,
        text: mode === "withdraw" ? "Withdrawal sent. It arrives in a few minutes." : "Deposit sent. It lands in a few minutes.",
      });
    } else {
      setResult({ ok: false, text: withoutVenueName(r.error ?? "That didn't go through.") });
    }
  };

  const rows: [string, string][] = byCard
    ? []
    : mode === "withdraw"
      ? [
          ["Available", withdrawable !== null ? usd(withdrawable) : "—"],
          ["Fee", fee ?? "—"],
          ["You receive", receive ?? "—"],
        ]
      : [
          [`Wallet on ${route.chainName}`, quote ? usdUnits(quote.usdcUnits) : "—"],
          ["Fee", fee ?? "—"],
          ["You receive", receive ?? "—"],
        ];

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex animate-sigma-overlay-in items-center justify-center bg-black/60 p-3"
      onPointerDown={(e) => {
        pressBeganOnScrim.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const began = pressBeganOnScrim.current;
        pressBeganOnScrim.current = false;
        if (began && e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-funds-sheet={mode}
        tabIndex={-1}
        className={cn(
          COLUMN_CARD,
          "flex max-h-[80vh] w-[min(380px,100%)] flex-col overflow-y-auto text-white shadow-[0_18px_40px_-12px_rgba(0,0,0,0.8)] outline-none"
        )}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-[#232723] px-3 py-2.5">
          <h2 id={titleId} className={cn(SECTION_TITLE, "shrink-0")}>
            {mode === "withdraw" ? "Withdraw" : "Deposit"}
          </h2>
          <button
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
            className={cn(
              "ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#8b938b] transition hover:text-white",
              FOCUS_RING
            )}
          >
            <X size={15} aria-hidden />
          </button>
        </div>

        <div className="px-3 py-3">
          <div className={cn(COLUMN_PILL_TRACK, "flex w-full")}>
            {(["deposit", "withdraw"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                disabled={busy}
                onClick={() => switchMode(m)}
                className={cn(
                  "h-8 flex-1 rounded-lg text-[12px] font-bold transition-colors duration-150",
                  FOCUS_RING,
                  mode === m ? COLUMN_PILL_ON : PILL_OFF
                )}
              >
                {m === "deposit" ? "Deposit" : "Withdraw"}
              </button>
            ))}
          </div>

          {mode === "deposit" && (
            <div className={cn(COLUMN_PILL_TRACK, "mt-2 flex w-full")}>
              {(["wallet", "card"] as const).map((src) => {
                const shut = src === "card" && !cardOpen;
                const on = src === "card" ? byCard : !byCard;
                return (
                  <button
                    key={src}
                    type="button"
                    aria-pressed={on}
                    disabled={busy || shut}
                    onClick={() => switchSource(src)}
                    className={cn(
                      "h-7 flex-1 rounded-lg text-[11.5px] font-bold transition-colors duration-150",
                      FOCUS_RING,
                      on ? COLUMN_PILL_ON : PILL_OFF,
                      shut && "cursor-not-allowed opacity-50"
                    )}
                  >
                    {src === "wallet" ? "From a wallet" : "Apple Pay / Card"}
                  </button>
                );
              })}
            </div>
          )}

          <label htmlFor={amountId} className={cn(MICRO, "mt-3 block")}>
            Amount
          </label>
          <input
            id={amountId}
            inputMode="decimal"
            autoComplete="off"
            placeholder="$0.00"
            value={amount}
            disabled={busy}
            onChange={(e) => {
              setAmount(e.target.value.replace(/[$,\s]/g, ""));
              setResult(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.repeat) void submit();
            }}
            className={cn(COLUMN_INPUT, "mt-1")}
          />

          <dl className="mt-2.5 space-y-1">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2 text-[12px] tabular-nums">
                <dt className="text-[#8b938b]">{k}</dt>
                <dd className="font-bold text-white">{v}</dd>
              </div>
            ))}
          </dl>

          {blocker && <p className="mt-2 text-[11.5px] text-[#fb7185]">{blocker}</p>}

          {mode === "deposit" && !byCard && address && (
            <div className="mt-2.5 min-w-0">
              <p className={MICRO}>
                {PERPS_NETWORK === "testnet" ? "Send test dollars" : "Send dollars"} on {route.chainName} to your wallet
              </p>
              <div className="mt-0.5 flex items-start gap-2">
                <span className="min-w-0 flex-1 break-all font-mono text-[11.5px] text-white">{address}</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(address)
                      .then(() => setCopied(true))
                      .catch(() => setCopied(false));
                  }}
                  className={cn("shrink-0 rounded text-[11px] font-bold text-[#8b938b] hover:text-white", FOCUS_RING)}
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          )}

          {mode === "deposit" && PERPS_NETWORK === "testnet" && (
            <a
              href={CIRCLE_TESTNET_FAUCET_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={cn("mt-2 inline-block rounded text-[11px] font-bold text-[#8b938b] hover:text-white", FOCUS_RING)}
            >
              Get test funds
            </a>
          )}

          <button
            type="button"
            disabled={!ready}
            onClick={(e) => {
              if (e.detail > 1) return;
              void submit();
            }}
            className={cn(
              "mt-3 h-10 w-full rounded-xl px-2 text-[14px] font-bold transition",
              FOCUS_RING,
              ready ? PLACE_ORDER_GREEN : "bg-[#232723] text-[#8b938b]"
            )}
          >
            {busy
              ? mode === "withdraw"
                ? "Withdrawing…"
                : byCard
                  ? "Opening…"
                  : "Depositing…"
              : mode === "withdraw"
                ? "Withdraw"
                : byCard
                  ? "Continue"
                  : "Deposit"}
          </button>
          {result && (
            <p role="status" className={cn("mt-1.5 text-[11.5px]", result.ok ? "text-[#c9d1c9]" : "text-[#fb7185]")}>
              {result.text}
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

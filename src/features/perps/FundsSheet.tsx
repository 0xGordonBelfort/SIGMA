"use client";
// Deposit and Withdraw: one sheet, centred over the page like the order
// book's expand modal (OrderBook.tsx BookModal) and built from the same pieces
// — COLUMN_CARD, SECTION_TITLE, the pill track, COLUMN_INPUT, Place Order's
// green. No new styling. Dollar figures only, no token names (the display
// fiction).
//
// It is the app's ONE funding sheet (founder 2026-11-23: "extend it, don't
// duplicate it"). Perps opens it from the Account card's Deposit · Withdraw
// row and the ticket's "Deposit" slot, passing its own account; every other
// Deposit / Fund / Buy-crypto control in the app opens it through
// openFundingSheet() (components/wallet/fundingSheet.ts), which
// FundingSheetHost renders.
//
// THE CHAIN ROW: six chains, the three active ones first —
//   - Solana: Apple Pay / Card through Privy's Solana checkout into the Sigma
//     Wallet, or "From a wallet" (the Solana address). Withdraw hands off to
//     the existing WithdrawModal.
//   - Arbitrum (wearing the Hyperliquid mark: this is where perps live): the
//     perps deposit exactly as before — "From a wallet" (send dollars to the
//     tester's own address on the deposit's source chain, then Deposit over
//     hl/deposit.ts) and "Apple Pay / Card" (hl/onramp.ts, mainnet only, so it
//     sits disabled while config.ts pins the test network). Withdraw is the
//     perps withdraw (hl/withdraw.ts). On the test network the deposit side
//     also links the faucet ("Get test funds").
//   - Robinhood: "From a wallet" (the embedded EVM address). Apple Pay / Card
//     is refused: Privy's card checkout does not list chain 4663 and falls
//     back silently to Ethereum mainnet for chains it does not know
//     (PrivySdkHost's caveat), so it is never asked. Withdraw hands off to the
//     existing WithdrawModal on Robinhood.
//   - Base, BNB, Ethereum: greyed out with a "Coming soon" badge.
//
// ON A PHONE it says nothing of what is a test network or not open: those
// three chains are left out and its sentences go through phoneWords. The
// network dollars have to be sent on is still named to the letter.
// Every money move goes through the narrow wallet bridges.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { X } from "lucide-react";
import { cn } from "@/features/max-ai/host";
import { MICRO, PILL_OFF } from "@/features/max-ai/tokens";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { AppleGlyph } from "@/components/ui/AppleGlyph";
import { SlideOnPhone } from "@/components/ui/SlideOnPhone";
import {
  FUNDING_CHAINS,
  FUNDING_CHAIN_LABEL,
  FUNDING_CHAIN_PLATE,
  FUNDING_SOON_CHAINS,
  cardOpenOn,
  type FundingChain,
} from "@/components/wallet/fundingSheet";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { tryFundWallet, useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { MONEY_CHAINS } from "@/lib/wallets/chains";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { COLUMN_CARD, PLACE_ORDER_GREEN } from "./columnTheme";
import { COLUMN_INPUT, COLUMN_PILL_ON, COLUMN_PILL_TRACK, FOCUS_RING, SECTION_TITLE, keepTabInside } from "./SidebarSection";
import { CIRCLE_TESTNET_FAUCET_URL, PERPS_NETWORK } from "./config";
import { CCTP_ROUTES, MIN_DEPOSIT_USD, depositBlocker, depositMaxFee, usdToUnits } from "./hl/deposit";
import { onrampAvailable } from "./hl/onramp";
import { WITHDRAW_FEE_USD, canonicalUsd } from "./hl/withdraw";
import { phoneWords } from "./phone/phoneWords";
import { useActivePerps } from "./useActivePerps";
import type { DepositQuote, Testnet } from "./useTestnet";

// The existing Solana / Robinhood withdraw flow, loaded only when handed to.
const WithdrawModal = dynamic(() => import("@/components/wallet/WithdrawModal").then((m) => m.WithdrawModal), {
  ssr: false,
});

export type FundsMode = "deposit" | "withdraw";
type DepositSource = "wallet" | "card";

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const usdUnits = (u: bigint) => usd(Number(u) / 1e6);
/** Server and venue messages can name the venue; user-facing copy must not. */
const withoutVenueName = (text: string) =>
  text.replace(/\bHyperliquid\s+testnet\b/gi, "the test network").replace(/\bHyperliquid\b/gi, "the venue");

const EMBEDDED = new Set(["privy", "privy-v2"]);
const ROBINHOOD_WITHDRAW_OPEN = MONEY_CHAINS.includes("robinhood");
const SUBMIT = "mt-3 h-10 w-full rounded-xl px-2 text-[14px] font-bold transition";
const SUBMIT_OFF = "bg-[#232723] text-[#8b938b]";

export function FundsSheet({
  testnet,
  mode: initialMode,
  chain: initialChain,
  onClose,
}: {
  /** The Perps account, when Perps opens the sheet. Absent (the app-wide
   *  host), the Arbitrum tab reads the same account itself, only while open. */
  testnet?: Testnet | null;
  mode: FundsMode;
  /** The tab to open on. Defaults to Arbitrum from Perps, else Solana. */
  chain?: FundingChain;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<FundsMode>(initialMode);
  const [chain, setChain] = useState<FundingChain>(initialChain ?? (testnet ? "arbitrum" : "solana"));
  const [busy, setBusy] = useState(false);
  const [handoff, setHandoff] = useState<"solana" | "robinhood" | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const pressBeganOnScrim = useRef(false);

  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  // While money is moving the sheet stays where it is (no Escape-to-close),
  // and a checkout on top of it owns the keyboard. Once handed to the withdraw
  // flow, that flow does.
  const busyRef = useRef(false);
  busyRef.current = busy || handoff !== null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busyRef.current) return;
      // Privy's checkout (or any other dialog) is on top and holds focus: its
      // keys are its own. Privy's Solana funding resolves as soon as its modal
      // opens, so `busy` alone cannot cover that window.
      const panel = panelRef.current;
      const focused = document.activeElement;
      if (panel && focused && focused !== document.body && !panel.contains(focused)) return;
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

  if (handoff) return <WithdrawModal initialChain={handoff} onClose={onClose} />;

  const body =
    chain === "arbitrum" ? (
      testnet ? (
        <PerpsFunds testnet={testnet} mode={mode} busy={busy} setBusy={setBusy} />
      ) : (
        <PerpsFundsLive mode={mode} busy={busy} setBusy={setBusy} />
      )
    ) : chain === "solana" ? (
      <SolanaFunds mode={mode} busy={busy} setBusy={setBusy} onWithdraw={() => setHandoff("solana")} />
    ) : (
      <RobinhoodFunds mode={mode} onWithdraw={() => setHandoff("robinhood")} />
    );

  return createPortal(
    // z-[300]: opened app-wide now, so above the mobile nav (z-[100]) and the
    // Super Chat sheet (z-[100]) it can be opened from.
    <div
      className="fixed inset-0 z-[300] flex animate-sigma-overlay-in items-center justify-center bg-black/60 p-3"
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
        data-funds-chain={chain}
        tabIndex={-1}
        className={cn(
          COLUMN_CARD,
          "flex max-h-[85vh] w-[min(380px,100%)] flex-col overflow-y-auto text-white shadow-[0_18px_40px_-12px_rgba(0,0,0,0.8)] outline-none"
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
          <ChainRow chain={chain} busy={busy} onPick={setChain} />

          <div className={cn(COLUMN_PILL_TRACK, "mt-2 flex w-full")}>
            {(["deposit", "withdraw"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                disabled={busy}
                onClick={() => setMode(m)}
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

          {/* Keyed so a tab or side switch starts clean (amount, result). */}
          <div key={`${chain}:${mode}`}>{body}</div>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Six chains, three to a row: the active three first, then the three
 *  coming soon, visible but disabled. */
function ChainRow({ chain, busy, onPick }: { chain: FundingChain; busy: boolean; onPick: (c: FundingChain) => void }) {
  const cell = "relative flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-lg px-1.5 text-[12px] font-bold";
  return (
    <div role="group" aria-label="Chain" className={cn(COLUMN_PILL_TRACK, "grid w-full grid-cols-3 gap-y-1")}>
      {FUNDING_CHAINS.map((c) => (
        <button
          key={c}
          type="button"
          aria-pressed={chain === c}
          disabled={busy}
          onClick={() => onPick(c)}
          className={cn(cell, "transition-colors duration-150", FOCUS_RING, chain === c ? COLUMN_PILL_ON : PILL_OFF)}
        >
          <ChainPlate chain={FUNDING_CHAIN_PLATE[c]} size={14} />
          <span className="truncate">{FUNDING_CHAIN_LABEL[c]}</span>
        </button>
      ))}
      {FUNDING_SOON_CHAINS.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`${FUNDING_CHAIN_LABEL[c]}, coming soon`}
          disabled
          className="flex min-w-0 cursor-not-allowed flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-[12px] font-bold text-[#5d655d] max-lg:hidden"
        >
          <span className="flex min-w-0 max-w-full items-center gap-1.5">
            <ChainPlate chain={FUNDING_CHAIN_PLATE[c]} size={14} className="opacity-40 grayscale" />
            <span className="truncate">{FUNDING_CHAIN_LABEL[c]}</span>
          </span>
          <span className="whitespace-nowrap rounded-[4px] border border-[#2a2f2a] px-1 py-px text-[8px] font-bold uppercase leading-none tracking-wide text-[#8b938b]">
            Coming soon
          </span>
        </button>
      ))}
    </div>
  );
}

/** The two deposit sources, the card one closed where no checkout exists. */
function SourcePills({
  source,
  cardOpen,
  busy,
  onPick,
}: {
  source: DepositSource;
  cardOpen: boolean;
  busy: boolean;
  onPick: (s: DepositSource) => void;
}) {
  return (
    <div className={cn(COLUMN_PILL_TRACK, "mt-2 flex w-full")}>
      {(["wallet", "card"] as const).map((src) => {
        const shut = src === "card" && !cardOpen;
        const on = src === "card" ? source === "card" && cardOpen : !(source === "card" && cardOpen);
        return (
          <button
            key={src}
            type="button"
            aria-pressed={on}
            disabled={busy || shut}
            onClick={() => onPick(src)}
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
  );
}

/** "Send … on <network> to your wallet", the address and a Copy control. */
function AddressBlock({ label, address }: { label: string; address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2.5 min-w-0">
      <p className={MICRO}>{label}</p>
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
  );
}

/** The Apple Pay / Card button: the Apple mark, then "Pay / Card". */
function CardLabel() {
  return (
    <span className="inline-flex items-center justify-center gap-1">
      <AppleGlyph size={14} />
      Pay / Card
    </span>
  );
}

// ── Solana ────────────────────────────────────────────────────────────────

function SolanaFunds({
  mode,
  busy,
  setBusy,
  onWithdraw,
}: {
  mode: FundsMode;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onWithdraw: () => void;
}) {
  const wallet = useSigmaWallet();
  const address = wallet.address;
  const cardOpen = cardOpenOn("solana", { hasAddress: !!address, perpsMainnet: PERPS_NETWORK === "mainnet" });
  const [source, setSource] = useState<DepositSource>("card");
  const byCard = source === "card" && cardOpen;

  if (mode === "withdraw") {
    return (
      <button
        type="button"
        disabled={!address}
        onClick={onWithdraw}
        className={cn(SUBMIT, FOCUS_RING, address ? PLACE_ORDER_GREEN : SUBMIT_OFF)}
      >
        Continue
      </button>
    );
  }

  const buy = async () => {
    if (!byCard || busy) return;
    setBusy(true);
    // Toasts on refusal; then the address is the way in.
    const ok = await tryFundWallet(wallet);
    setBusy(false);
    if (!ok) setSource("wallet");
  };

  return (
    <>
      <SourcePills source={source} cardOpen={cardOpen} busy={busy} onPick={setSource} />
      {!byCard && address && <AddressBlock label="Send on Solana to your wallet" address={address} />}
      {!address && <p className="mt-2.5 text-[11.5px] text-[#8b938b]">Your wallet is still being set up.</p>}
      {byCard && (
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            if (e.detail > 1) return;
            void buy();
          }}
          className={cn(SUBMIT, FOCUS_RING, busy ? SUBMIT_OFF : "bg-white text-black hover:bg-[#e4e7e4]")}
        >
          {busy ? "Opening…" : <CardLabel />}
        </button>
      )}
    </>
  );
}

// ── Robinhood ─────────────────────────────────────────────────────────────

function RobinhoodFunds({ mode, onWithdraw }: { mode: FundsMode; onWithdraw: () => void }) {
  const phone = usePhoneLayout();
  const snap = usePrivySnapshot();
  // The embedded EVM wallet: the first embedded entry, the same one the perps
  // account and the on-ramp use (hl/onramp.ts onrampTarget). Never a
  // connected wallet: a deposit address must be one this session signs for.
  const address = useMemo(() => {
    const embedded = (snap.wallets ?? []).find((w) => EMBEDDED.has(w?.walletClientType ?? ""));
    const a = embedded?.address ?? "";
    return /^0x[0-9a-fA-F]{40}$/.test(a) ? a : null;
  }, [snap.wallets]);

  if (mode === "withdraw") {
    // Only where money moves on Robinhood (chains.ts moneyEnabled; off on its
    // test network): elsewhere the withdraw flow would start on a chain its
    // own picker does not offer.
    const open = !!address && ROBINHOOD_WITHDRAW_OPEN;
    return (
      <>
        <button
          type="button"
          disabled={!open}
          onClick={onWithdraw}
          className={cn(SUBMIT, FOCUS_RING, open ? PLACE_ORDER_GREEN : SUBMIT_OFF)}
        >
          Continue
        </button>
        {!ROBINHOOD_WITHDRAW_OPEN && (
          <p className="mt-1.5 text-[11.5px] text-[#8b938b]">
            {phone ? "Withdrawals on Robinhood aren't available right now." : "Withdrawals on Robinhood Chain open with mainnet."}
          </p>
        )}
      </>
    );
  }
  return (
    <>
      {/* Card is refused on Robinhood (see the header): the pill stays shut. */}
      <SourcePills source="wallet" cardOpen={false} busy={false} onPick={() => {}} />
      {address ? (
        <AddressBlock label={`Send on ${phone ? "Robinhood" : robinhoodChain.name} to your wallet`} address={address} />
      ) : (
        <p className="mt-2.5 text-[11.5px] text-[#8b938b]">Your wallet is still being set up.</p>
      )}
    </>
  );
}

// ── Arbitrum (perps) ──────────────────────────────────────────────────────

/** The app-wide host has no Perps account to hand in: read it here, only
 *  while the Arbitrum tab is open. */
function PerpsFundsLive(props: { mode: FundsMode; busy: boolean; setBusy: (b: boolean) => void }) {
  const testnet = useActivePerps();
  return <PerpsFunds testnet={testnet} {...props} />;
}

function PerpsFunds({
  testnet,
  mode,
  busy,
  setBusy,
}: {
  testnet: Testnet;
  mode: FundsMode;
  busy: boolean;
  setBusy: (b: boolean) => void;
}) {
  const phone = usePhoneLayout();
  const says = phone ? phoneWords : withoutVenueName;
  const funds = testnet.tester?.funds ?? null;
  const address = testnet.tester?.address ?? null;
  const withdrawable = testnet.state.account?.withdrawable ?? null;
  const [amount, setAmount] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [quote, setQuote] = useState<DepositQuote | null>(null);
  const [quoteFailed, setQuoteFailed] = useState(false);
  const [source, setSource] = useState<DepositSource>("wallet");
  const cardOpen = onrampAvailable();
  const amountId = useId();
  const route = CCTP_ROUTES[PERPS_NETWORK];
  const byCard = mode === "deposit" && source === "card" && cardOpen;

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
      setResult({ ok: false, text: says(r.error ?? "That didn't go through.") });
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

  return (
    <>
      {mode === "deposit" && <SourcePills source={source} cardOpen={cardOpen} busy={busy} onPick={switchSource} />}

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
          if (e.key !== "Enter" || e.repeat) return;
          // On a phone it only puts the keyboard away: the slide is what moves money.
          if (phone) e.currentTarget.blur();
          else void submit();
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

      {blocker && <p className="mt-2 text-[11.5px] text-[#fb7185]">{says(blocker)}</p>}

      {mode === "deposit" && !byCard && address && (
        <AddressBlock
          label={`${PERPS_NETWORK === "testnet" && !phone ? "Send test dollars" : "Send dollars"} on ${route.chainName} to your wallet`}
          address={address}
        />
      )}

      {mode === "deposit" && PERPS_NETWORK === "testnet" && (
        <a
          href={CIRCLE_TESTNET_FAUCET_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={cn("mt-2 inline-block rounded text-[11px] font-bold text-[#8b938b] hover:text-white", FOCUS_RING)}
        >
          {phone ? "Get dollars from Circle" : "Get test funds"}
        </a>
      )}

      <SlideOnPhone
        className="mt-3"
        // By card, it opens the seller's own window.
        when={!byCard}
        label={busy ? (mode === "withdraw" ? "Withdrawing…" : "Depositing…") : mode === "withdraw" ? "Slide to withdraw" : "Slide to deposit"}
        ready={ready}
        busy={busy}
        onConfirm={() => void submit()}
      >
      <button
        type="button"
        disabled={!ready}
        onClick={(e) => {
          if (e.detail > 1) return;
          void submit();
        }}
        className={cn(SUBMIT, FOCUS_RING, ready ? PLACE_ORDER_GREEN : SUBMIT_OFF)}
      >
        {busy ? (
          mode === "withdraw" ? "Withdrawing…" : byCard ? "Opening…" : "Depositing…"
        ) : mode === "withdraw" ? (
          "Withdraw"
        ) : byCard ? (
          <CardLabel />
        ) : (
          "Deposit"
        )}
      </button>
      </SlideOnPhone>
      {result && (
        <p role="status" className={cn("mt-1.5 text-[11.5px]", result.ok ? "text-[#c9d1c9]" : "text-[#fb7185]")}>
          {result.text}
        </p>
      )}
    </>
  );
}

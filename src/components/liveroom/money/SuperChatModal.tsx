"use client";

// SuperChatModal — the redesigned Live Room v2 Super Chat composer (preview).
//
// Scoped to the phone frame (absolute inset-0). This is a MOCK, design-facing
// modal — it does NOT touch the real money path (the production component is
// `@/components/stream/SuperChatComposer`, which stays untouched). What's new
// here vs the old composer:
//   • Pay with SOL, USDC, OR any SPL token launched on the platform (the Stripe
//     card path is gone). An Apple Pay "top up balance" affordance appears when
//     your wallet is short.
//   • Platform rake is 15% (creator receives 85%); charity split still 100%.
//   • A clean, modern visual pass.
//   • On send it awards diamonds 1:1 to the sender AND the creator and fires
//     the big diamond explosion (handled by the parent via `onSend`).
//
// `amount` is always the USD value of the tip (familiar + drives the split and
// the diamond reward). The selected token only changes how it settles: SOL
// shows the token amount ("Send 0.13 SOL"); USDC + SPL tokens show the USD value
// + ticker ("Send $20 USDC" / "Send $20 SIGMA"), converted at a mock price.

import { useState } from "react";
import {
  X,
  Heart,
  User,
  Gem,
  Wallet,
  Check,
  Send,
  ChevronDown,
  Search,
  ArrowLeft,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { SigmaMark } from "@/components/ui/SigmaMark";

const QUICK_AMOUNTS = [5, 10, 20, 50, 100] as const;
const MAX_USD = 5000;
const CREATOR_PCT = 85; // rake is now 15%

type Recipient = "creator" | "charity";

// A token you can pay with: SOL + USDC, plus any SPL token launched on the
// platform. `priceUsd` converts the USD tip value into a token amount; `balance`
// is a mock wallet balance so the Apple Pay top-up affordance is demoable.
interface PayToken {
  id: string;
  ticker: string;
  name: string;
  glyph: string;
  priceUsd: number;
  balance: number;
  tint: "violet" | "sky" | "green";
  /** Launched on Sigma → grouped after SOL/USDC in the picker. */
  platform?: boolean;
}
const PAY_TOKENS: PayToken[] = [
  {
    id: "SOL",
    ticker: "SOL",
    name: "Solana",
    glyph: "◎",
    priceUsd: 150,
    balance: 0.35,
    tint: "violet",
  },
  {
    id: "USDC",
    ticker: "USDC",
    name: "USD Coin",
    glyph: "$",
    priceUsd: 1,
    balance: 40,
    tint: "sky",
  },
  // Any SPL token launched on the platform.
  {
    id: "SIGMA",
    ticker: "SIGMA",
    name: "Sigma",
    glyph: "Σ",
    priceUsd: 0.0021,
    balance: 1_200_000,
    tint: "green",
    platform: true,
  },
  {
    id: "WOJAK",
    ticker: "WOJAK",
    name: "Wojak Coin",
    glyph: "W",
    priceUsd: 0.00086,
    balance: 4_000_000,
    tint: "green",
    platform: true,
  },
  {
    id: "MAXX",
    ticker: "MAXX",
    name: "Max AI",
    glyph: "M",
    priceUsd: 0.00054,
    balance: 900_000,
    tint: "green",
    platform: true,
  },
  {
    id: "DGEN",
    ticker: "DGEN",
    name: "Degen Szn",
    glyph: "D",
    priceUsd: 0.0014,
    balance: 250_000,
    tint: "green",
    platform: true,
  },
  {
    id: "GIGA",
    ticker: "GIGA",
    name: "Gigachad",
    glyph: "G",
    priceUsd: 0.0032,
    balance: 60_000,
    tint: "green",
    platform: true,
  },
  {
    id: "PEPE",
    ticker: "PEPE",
    name: "Pepe Sigma",
    glyph: "P",
    priceUsd: 0.00041,
    balance: 8_000_000,
    tint: "green",
    platform: true,
  },
];

function fmtUsd(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}
// Token amount for a USD value: majors / stables (price ≥ $1) show up to 3
// decimals; cheap SPL tokens show whole numbers with thousands separators.
function fmtTokenAmount(n: number, t: PayToken): string {
  return t.priceUsd >= 1
    ? n.toLocaleString(undefined, { maximumFractionDigits: 3 })
    : Math.round(n).toLocaleString();
}

export interface SuperChatSend {
  amountUsd: number;
  /** Ticker of the token paid with (SOL / USDC / any platform SPL token). */
  token: string;
  recipient: Recipient;
  /** Diamonds awarded to EACH side (sender + creator each get this). */
  diamonds: number;
  message: string;
}

export function SuperChatModal({
  hostUsername,
  onClose,
  onSend,
}: {
  hostUsername: string;
  /** Accepted for call-site compatibility; the header no longer shows a PFP. */
  hostAvatarUrl?: string | null;
  onClose: () => void;
  onSend: (send: SuperChatSend) => void;
}) {
  const [amount, setAmount] = useState(20);
  const [token, setToken] = useState<PayToken>(PAY_TOKENS[1]); // default USDC
  const [recipient, setRecipient] = useState<Recipient>("creator");
  const [message, setMessage] = useState("");
  // Swap-style token picker: a trigger + a search sub-screen over the modal.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");

  const isCharity = recipient === "charity";
  const isSol = token.id === "SOL";
  // How many of the selected token cover this USD tip.
  const tokenAmount = amount / token.priceUsd;
  // Diamonds: 1 per $1, awarded to EACH side (1:1 sender ↔ creator split).
  const diamonds = Math.max(1, Math.round(amount));
  const creatorReceives = amount * (CREATOR_PCT / 100);
  const platformFee = amount * ((100 - CREATOR_PCT) / 100);

  // Real embedded-wallet handle — powers the top-up (Apple Pay / on-ramp)
  // affordance below. Null-safe outside the app providers (previews).
  const wallet = useSigmaWallet();
  const balanceUsd = token.balance * token.priceUsd;
  const insufficient = amount > balanceUsd;
  const balanceLabel = `${fmtTokenAmount(token.balance, token)} ${token.ticker}`;

  // SOL settles token-denominated ("Send 0.5 SOL"); USDC + SPL tokens show the
  // USD value + ticker ("Send $20 USDC" / "Send $20 SIGMA").
  const payLabel = isSol
    ? `Send ${fmtTokenAmount(tokenAmount, token)} SOL`
    : `Send ${fmtUsd(amount)} ${token.ticker}`;

  const submit = () => {
    // The balance strip and this guard must agree: a tip the wallet can't
    // cover is never sent (the CTA is disabled too — this is the backstop).
    if (amount <= 0 || insufficient) return;
    onSend({
      amountUsd: amount,
      token: token.ticker,
      recipient,
      diamonds,
      message,
    });
  };

  // Token-picker search (name / ticker; a real build would also resolve a
  // pasted mint address).
  const q = query.trim().toLowerCase();
  const shownTokens = q
    ? PAY_TOKENS.filter(
        (t) =>
          t.ticker.toLowerCase().includes(q) || t.name.toLowerCase().includes(q)
      )
    : PAY_TOKENS;

  return (
    <div
      className="absolute inset-0 z-[100] flex items-end justify-center bg-black/70 backdrop-blur-md p-2.5"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Send a Super Chat"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[440px] rounded-3xl border border-white/10 bg-ink-900 shadow-2xl flex flex-col overflow-hidden"
        style={{ maxHeight: "94%" }}
      >
        {/* Header */}
        <div className="shrink-0 flex items-center gap-2.5 px-4 pt-3.5 pb-3 border-b border-white/5">
          {/* Clean green Σ mark (no frame / double border). */}
          <span
            className="shrink-0 inline-flex items-center justify-center"
            style={{ filter: "drop-shadow(0 0 9px rgba(74,222,128,0.55))" }}
          >
            <SigmaMark
              size={30}
              fill="transparent"
              stroke="transparent"
              glyphFill="#4ade80"
              title="Sigma"
            />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[16px] font-extrabold text-white leading-none">
              Sigma Super Chat
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
          >
            <X size={17} />
          </button>
        </div>

        <div className="min-h-0 overflow-y-auto">
          {/* Amount hero */}
          <div className="px-5 pt-4 pb-3 text-center">
            <div
              className="text-[52px] font-extrabold tabular-nums leading-none"
              style={{
                color: amount > 0 ? "#4ade80" : "#94a3b8",
                textShadow:
                  amount > 0
                    ? "0 0 10px rgba(74,222,128,0.6), 0 0 20px rgba(74,222,128,0.32)"
                    : undefined,
              }}
            >
              {fmtUsd(amount)}
            </div>
            <div className="mt-1.5 text-[11px] uppercase tracking-widest text-ink-400 font-bold">
              {token.id === "USDC"
                ? "USDC"
                : `≈ ${fmtTokenAmount(tokenAmount, token)} ${token.ticker}`}
            </div>

            {/* Diamond reward preview — 1:1 to sender + creator. */}
            {amount > 0 && (
              <div
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-green-400/40 bg-green-500/10 px-3 py-1.5 text-[12px] font-bold text-green-200"
                style={{ boxShadow: "0 0 12px rgba(74,222,128,0.2)" }}
              >
                <Gem size={13} className="text-green-300" fill="currentColor" />
                <span className="tabular-nums text-green-300">
                  +{diamonds.toLocaleString()}
                </span>
                <span className="text-green-200/80 font-semibold">
                  to you &amp; @{hostUsername}
                </span>
              </div>
            )}
          </div>

          {/* Recipient split — Creator vs Charity. The 15% platform fee ALWAYS
              applies (charity is not a fee bypass): both recipients net 85%. */}
          <div className="px-4 pb-3">
            <div className="text-[10px] uppercase tracking-widest text-ink-400 font-bold mb-2 px-0.5">
              Send to
            </div>
            <div className="grid grid-cols-2 gap-2">
              <SplitPill
                selected={!isCharity}
                onSelect={() => setRecipient("creator")}
                icon={<User size={14} />}
                title="Creator"
                subtitle={`Gets ${fmtUsd(Number(creatorReceives.toFixed(2)))} · fee ${fmtUsd(Number(platformFee.toFixed(2)))}`}
                accent="green"
              />
              <SplitPill
                selected={isCharity}
                onSelect={() => setRecipient("charity")}
                icon={<Heart size={14} fill="currentColor" />}
                title="Charity"
                subtitle={`Cause ${fmtUsd(Number(creatorReceives.toFixed(2)))} · fee ${fmtUsd(Number(platformFee.toFixed(2)))}`}
                accent="pink"
              />
            </div>
          </div>

          {/* Slider + quick picks */}
          <div className="px-5 pb-1">
            <input
              type="range"
              min={0}
              max={MAX_USD}
              step={1}
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
              aria-label="Tip amount"
              className="w-full accent-green-400"
            />
            <div className="flex justify-between text-[10px] text-ink-500 font-bold tabular-nums">
              <span>$0</span>
              <span>${MAX_USD.toLocaleString()}</span>
            </div>
          </div>
          <div className="px-4 pt-2 pb-3 flex flex-wrap gap-1.5">
            {QUICK_AMOUNTS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setAmount(v)}
                className={cn(
                  "h-8 px-3 rounded-full text-xs font-bold transition border tabular-nums",
                  amount === v
                    ? "bg-green-500 text-black border-green-400"
                    : "bg-transparent text-ink-200 border-ink-600 hover:bg-ink-800"
                )}
              >
                ${v}
              </button>
            ))}
          </div>

          {/* Optional message */}
          <div className="px-4 pb-3">
            <input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Add a message (optional)"
              maxLength={200}
              className="w-full h-11 rounded-2xl bg-ink-800 border border-ink-700 px-3.5 text-sm text-white placeholder:text-ink-500 focus:outline-none focus:border-green-400/70 transition"
            />
          </div>

          {/* Pay with — a swap-style token selector: a trigger showing the
              chosen token + balance, opening a searchable token sub-screen. */}
          <div className="px-4 pb-2">
            <div className="text-[10px] uppercase tracking-widest text-ink-400 font-bold mb-2 px-0.5">
              Pay with
            </div>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setPickerOpen(true);
              }}
              aria-haspopup="dialog"
              className="w-full flex items-center gap-2.5 rounded-2xl border border-ink-700 bg-ink-800/60 px-3 py-2.5 hover:border-ink-500 transition text-left"
            >
              <TokenGlyph token={token} size={30} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-extrabold text-white leading-tight">
                  {token.ticker}
                </div>
                <div className="text-[10.5px] text-ink-400 leading-tight tabular-nums truncate">
                  Balance {balanceLabel}
                </div>
              </div>
              <ChevronDown size={18} className="shrink-0 text-ink-400" />
            </button>

            {/* Apple Pay top-up — only when the balance can't cover the tip. */}
            {insufficient && (
              <div className="mt-2 flex items-center gap-2 rounded-2xl border border-amber-400/40 bg-amber-500/10 px-3 py-2">
                <Wallet size={15} className="text-amber-300 shrink-0" />
                <div className="min-w-0 flex-1 text-[11px] text-amber-300 font-semibold leading-tight">
                  Not enough {token.ticker} — top up to cover {fmtUsd(amount)}
                </div>
                <button
                  type="button"
                  onClick={() => void wallet.fundWallet()}
                  className="shrink-0 h-8 px-3 rounded-full bg-white text-black text-[12px] font-bold inline-flex items-center gap-1 hover:bg-ink-100 transition"
                >
                  <AppleGlyph />
                  Pay
                </button>
              </div>
            )}
          </div>

          {/* Send */}
          <div className="px-4 pt-2 pb-3">
            <button
              type="button"
              onClick={submit}
              disabled={amount <= 0 || insufficient}
              className="w-full h-12 rounded-2xl bg-green-500 text-black font-extrabold text-sm inline-flex items-center justify-center gap-2 hover:bg-green-400 active:scale-[0.99] transition disabled:opacity-40 disabled:cursor-not-allowed"
              style={
                amount > 0 && !insufficient
                  ? { boxShadow: "0 0 18px rgba(74,222,128,0.45)" }
                  : undefined
              }
            >
              <Send size={16} />
              {insufficient ? `Not enough ${token.ticker}` : payLabel}
            </button>
            <div className="mt-2 flex items-center justify-center gap-1.5 text-[10px] text-ink-500">
              <Check size={11} className="text-green-400" />
              {100 - CREATOR_PCT}% platform fee · Super Chats are non-refundable
            </div>
          </div>
        </div>

        {/* Token-select sub-screen (swap style) — a searchable list of SOL,
            USDC, and every SPL token launched on the platform. Overlays the
            whole dialog so it is never clipped by the scroll region. */}
        {pickerOpen && (
          <div className="absolute inset-0 z-20 flex flex-col bg-ink-900">
            <div className="shrink-0 flex items-center gap-2 px-3 pt-3.5 pb-3 border-b border-white/5">
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                aria-label="Back"
                className="h-8 w-8 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white hover:bg-ink-800 transition"
              >
                <ArrowLeft size={18} />
              </button>
              <div className="text-[15px] font-extrabold text-white">
                Select token
              </div>
            </div>
            <div className="shrink-0 px-4 py-3">
              <div className="relative">
                <Search
                  size={15}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
                />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  autoFocus
                  placeholder="Search name, ticker, or paste address"
                  className="w-full h-11 rounded-2xl bg-ink-800 border border-ink-700 pl-9 pr-3 text-sm text-white placeholder:text-ink-500 focus:outline-none focus:border-green-400/70 transition"
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
              {shownTokens.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setToken(t);
                    setPickerOpen(false);
                  }}
                  className="w-full flex items-center gap-3 px-2 py-2.5 rounded-xl hover:bg-ink-800 transition text-left"
                >
                  <TokenGlyph token={t} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[14px] font-extrabold text-white">
                        {t.ticker}
                      </span>
                      {t.platform && (
                        <span className="text-[9px] uppercase tracking-wider font-bold text-green-300 bg-green-500/15 border border-green-400/30 rounded-full px-1.5 py-px leading-none">
                          Sigma
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-ink-400 truncate">
                      {t.name}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[12px] font-bold text-ink-200 tabular-nums">
                      {fmtTokenAmount(t.balance, t)}
                    </div>
                    <div className="text-[10px] text-ink-500">{t.ticker}</div>
                  </div>
                  {token.id === t.id && (
                    <Check size={16} className="text-green-400 shrink-0" />
                  )}
                </button>
              ))}
              {shownTokens.length === 0 && (
                <div className="pt-10 text-center text-[12px] text-ink-500">
                  No tokens match “{query}”.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* A recipient split option (Creator / Charity). */
function SplitPill({
  selected,
  onSelect,
  icon,
  title,
  subtitle,
  accent,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  accent: "green" | "pink";
}) {
  const on =
    accent === "pink"
      ? "border-pink-400 bg-pink-500/10"
      : "border-green-400 bg-green-500/10";
  const iconOn = accent === "pink" ? "text-pink-300" : "text-green-300";
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "text-left rounded-2xl border px-3 py-2.5 transition",
        selected ? on : "border-ink-700 bg-ink-800/50 hover:border-ink-500"
      )}
    >
      <div className="flex items-center gap-1.5 text-[13px] font-bold text-white">
        <span className={selected ? iconOn : "text-ink-300"}>{icon}</span>
        {title}
      </div>
      <div className="mt-0.5 text-[10.5px] text-ink-400 tabular-nums truncate">
        {subtitle}
      </div>
    </button>
  );
}

/* A token logo — square with rounded corners (on-brand), tinted per token. */
function TokenGlyph({ token, size = 30 }: { token: PayToken; size?: number }) {
  const badge =
    token.tint === "violet"
      ? "bg-violet-500/25 text-violet-200"
      : token.tint === "sky"
        ? "bg-sky-500/25 text-sky-200"
        : "bg-green-500/25 text-green-200";
  return (
    <span
      className={cn(
        "shrink-0 inline-flex items-center justify-center rounded-lg font-black",
        badge
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.46) }}
      aria-hidden
    >
      {token.glyph}
    </span>
  );
}

/* A tiny Apple mark for the Apple Pay top-up pill (lucide has no Apple logo). */
function AppleGlyph() {
  return (
    <svg
      width="11"
      height="13"
      viewBox="0 0 14 17"
      fill="currentColor"
      aria-hidden
      className="shrink-0"
    >
      <path d="M11.6 9c0-1.9 1.5-2.8 1.6-2.9-0.9-1.3-2.3-1.5-2.8-1.5-1.2-0.1-2.3 0.7-2.9 0.7-0.6 0-1.5-0.7-2.5-0.7-1.3 0-2.5 0.7-3.1 1.9-1.3 2.3-0.3 5.7 0.9 7.5 0.6 0.9 1.4 1.9 2.3 1.9 0.9 0 1.3-0.6 2.4-0.6 1.1 0 1.4 0.6 2.4 0.6 1 0 1.6-0.9 2.2-1.8 0.7-1 1-2 1-2.1-0.1 0-1.9-0.7-1.9-2.9zM9.8 3.3c0.5-0.6 0.9-1.5 0.7-2.3-0.8 0-1.7 0.5-2.2 1.1-0.5 0.5-0.9 1.4-0.8 2.2 0.9 0.1 1.7-0.4 2.3-1z" />
    </svg>
  );
}

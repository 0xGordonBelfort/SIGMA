"use client";

// Pump.Max — Create tab.
//
// Premium, calmer redesign. The form now reads as a stack of three
// big commitments (Identity → Wallets → Terms) with generous
// breathing room between sections. Each input has been sized up,
// the image-uploader takes pride of place at the top as a large
// dashed-border drop zone, and the terminal CTA is a bold
// "Launch on Pump.Max" button.
//
// Visual hierarchy
// ----------------
//   1. Hero uploader — biggest element, doubles as a live preview
//      once an image is dropped in. Tall (aspect-[4/3] on mobile,
//      capped on desktop) so it doesn't feel like a thumbnail.
//   2. Three section cards, each with serious internal padding,
//      large section headers (numbered + title + supporting copy)
//      and h-14 inputs for tap-friendliness.
//   3. Final Launch CTA — full-width, bold, white on black with a
//      subtle blue glow halo.
//
// Sections
// --------
//   • Token Identity — name, ticker, description.
//   • Wallets — developer wallet, revenue wallet, "receive my 5% as"
//     toggle (kept here because the choice determines what the
//     revenue wallet actually receives at fill).
//   • Launch Terms — the read-only key/value list explaining the
//     economics and the "Never Down More" floor.
//
// Premium touches preserved from the previous draft:
//   - Live card preview re-skins itself the second any field
//     changes (ticker, name, description) — buyers see exactly
//     what their card will look like.
//   - Wallet inputs prefix the Solana chain logo inside the field.
//   - Launch terms rendered as a divider-separated key/value list.

import { useRef, useState } from "react";
import {
  Coins,
  Image as ImageIcon,
  Loader2,
  Rocket,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  Wallet,
  X,
} from "lucide-react";
import { Input, Textarea } from "@/components/ui/Input";
import { Card } from "@/components/ui/Card";
import { SolanaChainLogo } from "@/components/wallet/ChainLogos";
import { PUMP_MAX, type PumpMaxRevenueMode } from "@/lib/pump-max";
import { cn } from "@/lib/utils";

// All inputs share this taller, breathier sizing — h-14 (56px) +
// extra horizontal padding so they don't feel like a 2010 web form.
const INPUT_BASE = "h-14 px-5 text-base";

export function CreateForm() {
  const [name, setName] = useState("");
  const [ticker, setTicker] = useState("");
  const [description, setDescription] = useState("");
  const [devWallet, setDevWallet] = useState("");
  const [revenueWallet, setRevenueWallet] = useState("");
  const [revenueMode, setRevenueMode] = useState<PumpMaxRevenueMode>("SOL");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Cheap client-side validation. Server re-validates everything.
  function validate(): string | null {
    if (!name.trim()) return "Pick a token name.";
    if (!ticker.trim()) return "Pick a ticker.";
    if (ticker.length > PUMP_MAX.MAX_TICKER_LENGTH) {
      return `Ticker must be at most ${PUMP_MAX.MAX_TICKER_LENGTH} characters.`;
    }
    if (!description.trim()) return "Add a description.";
    if (!devWallet.trim()) return "Paste a developer wallet address.";
    if (!revenueWallet.trim()) return "Paste a revenue wallet address.";
    if (!imageUrl) return "Upload a card image.";
    return null;
  }

  async function handleImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      // Reuse the existing stream-bg upload endpoint — same image
      // pipeline, same Supabase bucket. We can split it off into a
      // dedicated /api/upload/pump-max route later if validation needs
      // to differ.
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/stream-bg", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Upload failed (HTTP ${res.status})`);
      }
      const { publicUrl } = await res.json();
      setImageUrl(publicUrl);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function launch() {
    setError(null);
    const v = validate();
    if (v) {
      setError(v);
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/pump-max", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          ticker: ticker.trim().toUpperCase(),
          description: description.trim(),
          devWallet: devWallet.trim(),
          revenueWallet: revenueWallet.trim(),
          revenueMode,
          imageUrl,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          data.error ??
            `Launch endpoint not wired yet (HTTP ${res.status}). Form data is valid.`
        );
      }
      const data = await res.json();
      console.log("[pump-max] launched:", data);
      // Future: router.push(`/pump-max/${data.launch.id}`)
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    // max-w-2xl + space-y-10 between sections. Significantly more
    // generous than the previous max-w-xl / space-y-5 — gives every
    // section room to read as its own decision.
    <div className="mx-auto w-full max-w-2xl space-y-10 pb-8">
      {/* ─── Hero uploader / live card preview ──────────────────────
          Big, prominent, intentionally tall. On mobile it's nearly
          a square; on desktop we cap the height at ~360px so the
          rest of the form is reachable without a long scroll. */}
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        className={cn(
          "relative w-full rounded-3xl overflow-hidden group transition",
          "min-h-[260px] sm:min-h-[320px] lg:min-h-[360px]",
          "aspect-[4/3] sm:aspect-[16/10] lg:aspect-[16/9]",
          imageUrl
            ? "border border-ink-500 hover:border-white"
            : "border-2 border-dashed border-ink-500 hover:border-white bg-ink-900/40"
        )}
        style={
          imageUrl
            ? {
                backgroundImage: `url(${imageUrl})`,
                backgroundSize: "cover",
                backgroundPosition: "center",
              }
            : undefined
        }
        aria-label="Upload card image"
      >
        {/* Dark gradient — keeps text legible on whatever lands here */}
        <div
          className={
            imageUrl
              ? "absolute inset-0 bg-gradient-to-b from-black/30 via-black/45 to-black/85"
              : "absolute inset-0"
          }
        />

        <div className="relative h-full w-full flex flex-col items-center justify-center px-6 text-center">
          {imageUrl ? (
            <>
              {/* Top-left PREVIEW chip mirrors the Max Feed cards */}
              <span
                className="absolute top-4 left-4 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/60 backdrop-blur-md border border-white/30 text-white text-[10px] font-extrabold tracking-widest"
              >
                PREVIEW
              </span>
              {ticker && (
                <span className="absolute top-4 right-4 inline-flex items-center px-3 py-1.5 rounded-full bg-black/60 backdrop-blur-md border border-white/30 text-white text-xs font-extrabold tracking-wider">
                  ${ticker.toUpperCase()}
                </span>
              )}
              <h3 className="text-3xl lg:text-4xl font-extrabold text-white drop-shadow leading-tight line-clamp-2">
                {name || "Your token name"}
              </h3>
              {description && (
                <p className="text-sm lg:text-base text-ink-100/90 mt-3 line-clamp-2 max-w-md drop-shadow">
                  {description}
                </p>
              )}
              <span className="absolute bottom-4 right-4 text-[10px] uppercase tracking-widest font-bold text-white/85 bg-black/50 backdrop-blur px-2.5 py-1 rounded-full border border-white/20">
                Tap to replace
              </span>
            </>
          ) : (
            <>
              {/* Empty-state cluster — large icon, clear primary
                  copy, supportive hint underneath. The dashed
                  border around the whole button does the heavy
                  visual lifting; this content sells what to do
                  next. */}
              <div className="h-20 w-20 rounded-3xl border-2 border-dashed border-ink-400 bg-ink-900/60 inline-flex items-center justify-center mb-5">
                <UploadCloud size={32} className="text-ink-200" />
              </div>
              <div className="text-lg lg:text-xl font-extrabold text-white tracking-tight">
                Tap to upload card image
              </div>
              <div className="text-sm text-ink-300 mt-2 max-w-sm leading-relaxed">
                This becomes the background of your launch card on the
                Max Feed. 16:9 looks best — high-contrast meme art works
                better than photos.
              </div>
              <div className="inline-flex items-center gap-1.5 mt-5 text-[11px] uppercase tracking-widest font-bold text-ink-400">
                <ImageIcon size={12} />
                <span>PNG · JPG · WEBP up to 8 MB</span>
              </div>
            </>
          )}

          {uploading && (
            <div className="absolute inset-0 bg-black/70 flex items-center justify-center">
              <Loader2 className="animate-spin text-white" size={26} />
            </div>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleImage}
        />
      </button>

      {/* ─── Section 1 — Token Identity ─────────────────────────── */}
      <Card className="p-7 lg:p-8 space-y-7">
        <SectionHeader
          step={1}
          icon={<Sparkles size={14} />}
          title="Token Identity"
          subtitle="The name, ticker, and pitch buyers see on your card."
        />

        <Field label="Token name" hint="The full name shown on the card.">
          <Input
            className={INPUT_BASE}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Sigma Reserve"
            maxLength={48}
          />
        </Field>

        <Field
          label="Ticker"
          hint={`Uppercase letters/numbers only · Max ${PUMP_MAX.MAX_TICKER_LENGTH} characters.`}
        >
          <div className="relative">
            <span className="absolute left-5 top-1/2 -translate-y-1/2 text-ink-300 font-extrabold pointer-events-none text-lg">
              $
            </span>
            <Input
              className={cn(INPUT_BASE, "pl-9 pr-16 uppercase tracking-wide font-bold")}
              value={ticker}
              onChange={(e) =>
                setTicker(
                  e.target.value
                    .replace(/[^a-zA-Z0-9]/g, "")
                    .slice(0, PUMP_MAX.MAX_TICKER_LENGTH)
                    .toUpperCase()
                )
              }
              placeholder="SIGMA"
              maxLength={PUMP_MAX.MAX_TICKER_LENGTH}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
            />
            <span className="absolute right-5 top-1/2 -translate-y-1/2 text-[11px] text-ink-400 tabular-nums font-semibold">
              {ticker.length}/{PUMP_MAX.MAX_TICKER_LENGTH}
            </span>
          </div>
        </Field>

        <Field
          label="Description"
          hint="One or two sentences buyers will see on the launch card."
        >
          <Textarea
            className="px-5 py-4 text-base"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this token? Why should anyone care?"
            rows={5}
            maxLength={280}
          />
          <div className="text-[11px] text-ink-400 mt-2 text-right tabular-nums font-semibold">
            {description.length}/280
          </div>
        </Field>
      </Card>

      {/* ─── Section 2 — Wallets ────────────────────────────────── */}
      <Card className="p-7 lg:p-8 space-y-7">
        <SectionHeader
          step={2}
          icon={<Wallet size={14} />}
          title="Wallets"
          subtitle="Where the launch fee comes from and where your share lands."
        />

        <Field
          label="Developer wallet"
          hint={`On-chain identity for the launch. Pays the ${PUMP_MAX.CREATION_FEE_SOL} SOL creation fee.`}
        >
          <WalletInput
            value={devWallet}
            onChange={setDevWallet}
            placeholder="Solana address"
          />
        </Field>

        <Field
          label="Revenue wallet"
          hint="Where your share lands — SOL or token allocation, depending on the toggle below."
        >
          <WalletInput
            value={revenueWallet}
            onChange={setRevenueWallet}
            placeholder="Solana address"
          />
        </Field>

        {/* Sub-section: Receive my 5% as. Visually separated by a
            soft horizontal rule so it reads as a related-but-
            secondary decision under "Wallets". */}
        <div className="pt-2">
          <div className="text-sm font-semibold text-ink-100 mb-1">
            Receive my {PUMP_MAX.CREATOR_SUPPLY_PCT}% as
          </div>
          <p className="text-[12px] text-ink-400 mb-4">
            Pick how your creator share is paid out when the curve fills.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <ModeCard
              active={revenueMode === "SOL"}
              onClick={() => setRevenueMode("SOL")}
              title="SOL"
              subtitle="Pays out from the raise once the curve fills."
              icon={<SolanaChainLogo size={20} className="text-white" />}
            />
            <ModeCard
              active={revenueMode === "TOKENS"}
              onClick={() => setRevenueMode("TOKENS")}
              title="Tokens"
              subtitle="5% of supply mints to your wallet at launch."
              icon={<Coins size={18} className="text-white" />}
            />
          </div>
        </div>
      </Card>

      {/* ─── Section 3 — Launch Terms ───────────────────────────── */}
      <Card className="p-7 lg:p-8">
        <SectionHeader
          step={3}
          icon={<ShieldCheck size={14} className="text-green-300" />}
          title="Launch Terms"
          subtitle="Read-only economics for every Pump.Max launch."
        />

        <ul className="mt-6 divide-y divide-ink-700/60">
          <TermRow label="Creation fee" value={`${PUMP_MAX.CREATION_FEE_SOL} SOL`} />
          <TermRow label="Max raise" value={`${PUMP_MAX.MAX_RAISE_SOL} SOL`} />
          <TermRow label="Platform fee" value={`${PUMP_MAX.PLATFORM_FEE_SOL} SOL`} />
          <TermRow
            label="Max buy / wallet"
            value={`${PUMP_MAX.MAX_BUY_PER_USER_SOL} SOL`}
          />
          <TermRow
            label="Creator share"
            value={`${PUMP_MAX.CREATOR_SUPPLY_PCT}% of supply`}
          />
          <TermRow
            label="Platform share"
            value={`${PUMP_MAX.PLATFORM_SUPPLY_PCT}% of supply`}
          />
          <TermRow
            label='"Never Down More"'
            value={`${PUMP_MAX.HAIRCUT_CAP_PCT}% drawdown cap`}
            highlight
          />
        </ul>
      </Card>

      {/* ─── Error ──────────────────────────────────────────────── */}
      {error && (
        <div className="flex items-start gap-2 rounded-2xl border border-red-500/40 bg-red-500/10 px-5 py-4 text-sm text-red-200">
          <X size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* ─── Launch button ───────────────────────────────────────
          Big, white, bold, slightly lifted on hover with a subtle
          blue glow so it reads as the page's terminal action. */}
      <button
        type="button"
        onClick={launch}
        disabled={submitting || uploading}
        className="
          w-full h-16 rounded-2xl
          bg-white text-black
          font-extrabold text-lg tracking-tight
          flex items-center justify-center gap-2.5
          transition
          hover:bg-ink-100 hover:scale-[1.005] active:scale-[0.995]
          disabled:opacity-60 disabled:pointer-events-none
        "
        style={{
          boxShadow:
            "0 0 22px rgba(255, 255, 255, 0.2), 0 0 48px rgba(59, 130, 246, 0.22)",
        }}
      >
        {submitting ? (
          <Loader2 size={20} className="animate-spin" />
        ) : (
          <Rocket size={20} strokeWidth={2.5} />
        )}
        Launch on Pump.Max
      </button>

      <p className="text-[12px] text-ink-400 text-center leading-relaxed pb-2 max-w-md mx-auto">
        By launching on Pump.Max, you agree to pay the{" "}
        {PUMP_MAX.CREATION_FEE_SOL} SOL creation fee. All launches are
        subject to Pump.fun&rsquo;s bonding curve mechanics. Pump.Max is
        designed to limit maximum drawdown to {PUMP_MAX.HAIRCUT_CAP_PCT}%
        from your entry price. Token launches carry significant risk —
        only deploy capital you can afford to lose.
      </p>
    </div>
  );
}

/* ── Sub-components ─────────────────────────────────────────────── */

/**
 * Section header with a numbered step badge, an icon, a bold title,
 * and a quiet supporting line. Designed to make each section feel
 * like a deliberate stage of the flow rather than a generic group.
 */
function SectionHeader({
  step,
  icon,
  title,
  subtitle,
}: {
  step: number;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="flex items-start gap-4">
      <div className="h-10 w-10 rounded-2xl border border-ink-500 bg-ink-900 inline-flex items-center justify-center shrink-0">
        <span className="text-[13px] font-black text-white tabular-nums">
          {step}
        </span>
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-ink-200">{icon}</span>
          <h2 className="text-lg font-extrabold tracking-tight text-white">
            {title}
          </h2>
        </div>
        <p className="text-[13px] text-ink-400 mt-1 leading-relaxed">
          {subtitle}
        </p>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="block text-sm font-semibold mb-1.5 text-white">
        {label}
      </label>
      {hint && <p className="text-[12px] text-ink-400 mb-3 leading-relaxed">{hint}</p>}
      {children}
    </div>
  );
}

/**
 * Wallet address input with the Solana chainlogo prefix-locked into the
 * left side of the field. Makes the chain affiliation unmistakable.
 */
function WalletInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="relative">
      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-300 pointer-events-none">
        <SolanaChainLogo size={16} className="text-ink-300" />
      </span>
      <Input
        className={cn(INPUT_BASE, "pl-12 font-mono text-sm")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
    </div>
  );
}

/**
 * Big tappable revenue-mode card. Larger than a segmented button so the
 * decision feels weighty, with an icon + title + sub-line so the user
 * knows exactly what each choice means without reading away from the
 * card.
 */
function ModeCard({
  active,
  onClick,
  title,
  subtitle,
  icon,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative text-left rounded-2xl border p-5 transition flex flex-col gap-3",
        active
          ? "border-white bg-white/5 text-white"
          : "border-ink-600 bg-ink-900/30 text-ink-200 hover:border-ink-400"
      )}
      style={
        active
          ? {
              boxShadow: "0 0 14px rgba(255, 255, 255, 0.15)",
            }
          : undefined
      }
    >
      <div
        className={cn(
          "h-10 w-10 rounded-xl border inline-flex items-center justify-center",
          active ? "border-white/40 bg-white/10" : "border-ink-600 bg-ink-900"
        )}
      >
        {icon}
      </div>
      <div>
        <div className="text-base font-extrabold">{title}</div>
        <div className="text-[12px] text-ink-400 mt-1 leading-snug">
          {subtitle}
        </div>
      </div>
      {active && (
        <span className="absolute top-4 right-4 h-2 w-2 rounded-full bg-white" />
      )}
    </button>
  );
}

function TermRow({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <li className="flex items-center justify-between py-3.5 first:pt-1 last:pb-1">
      <span className="text-sm text-ink-300">{label}</span>
      <span
        className={cn(
          "text-sm font-bold tabular-nums",
          highlight ? "text-green-300" : "text-white"
        )}
      >
        {value}
      </span>
    </li>
  );
}

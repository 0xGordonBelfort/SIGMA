"use client";

// FairLaunchCreateForm — pump.fun-style token creation card. Sits at
// the top of the middle column on /launchpad. The form collects:
//
//   • Image (square graphic; drag-drop or click-to-upload)
//   • Name (full token name, e.g. "Sigma Reserve")
//   • Ticker (3–6 char uppercase symbol)
//   • Tagline (one-liner shown on the cue card)
//   • Description (long-form, shown in the right rail)
//   • Socials: Twitter, Telegram, Website (optional)
//   • Optional first-buy amount in SOL — Fair Launches let the
//     creator buy tokens atomically in the same tx that creates
//     the market (matches the `create_fair_launch` instruction).
//
// On submit: drives the `runFairLaunchPipeline` orchestrator end-to-
// end (grind mint → upload image → POST metadata → sign on-chain
// create tx). Pipeline progress is surfaced in real-time via the
// `currentStep` state so the user sees what's happening between
// click and confirmation.
//
// Wallet gating
// -------------
// The submit button stays disabled (with "Connect Sigma wallet"
// copy) until `useSigma().ready` flips true. Clicking the disabled
// CTA fires the connect flow via `sigma.connect()` so users don't
// have to bounce out to /settings. Once the wallet shows up in the
// hook, the button re-enables.
//
// Visual language matches the prediction-markets create modal /
// CreatePresaleModal: rounded plates, hairline borders, sigma-green
// primary CTA, ink-950 input fields.

import { useRef, useState } from "react";
import {
  Camera,
  Check,
  Coins,
  Globe2,
  Loader2,
  Rocket,
  Send,
  Twitter,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useSigma } from "@/lib/solana/useSigma";
import { LaunchPreview } from "./LaunchPreview";
import {
  describeStep,
  PipelineError,
  runFairLaunchPipeline,
  type LaunchPipelineStep,
} from "@/lib/solana/launchPipeline";

/** Payload emitted to the OPTIONAL `onSubmit` callback after the
 *  pipeline finishes. Lets parent pages react to a successful launch
 *  (toast, redirect, optimistic insert into the launch list) without
 *  the form having to know about the parent's state. */
export interface FairLaunchSubmitPayload {
  mint: string;
  signature: string;
  name: string;
  ticker: string;
  tagline: string;
  description: string;
  imageUrl: string | null;
  socials: {
    twitter?: string;
    telegram?: string;
    website?: string;
  };
  firstBuySol: number;
}

interface FairLaunchCreateFormProps {
  /** Optional callback — fires once the pipeline lands a confirmed
   *  on-chain tx. Parents that want to optimistically insert into
   *  the launchpad's local list can hook here. Awaited so the parent
   *  can refetch before we reset the form. */
  onSubmit?: (payload: FairLaunchSubmitPayload) => Promise<void> | void;
}

const TICKER_REGEX = /^[A-Z0-9]{3,6}$/;

export function FairLaunchCreateForm({ onSubmit }: FairLaunchCreateFormProps) {
  // Wallet hook drives the connect-prompt + readiness gating. We
  // call this at the top so the component re-renders whenever the
  // wallet snapshot changes (e.g. user signs in mid-form, the CTA
  // flips from "Connect wallet" → "Launch token" without a remount).
  const sigma = useSigma();

  const [name, setName] = useState("");
  const [ticker, setTicker] = useState("");
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");
  const [website, setWebsite] = useState("");
  const [firstBuy, setFirstBuy] = useState("");
  // We keep BOTH the File (for the upload) and a base64 data URL (for
  // the preview). The data URL is purely visual; the File is what we
  // POST via multipart to /api/launchpad/upload.
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Real-time pipeline step indicator. null between submits, a step
  // name while running, and "complete" briefly before the success
  // banner takes over.
  const [currentStep, setCurrentStep] = useState<LaunchPipelineStep | null>(
    null
  );
  // On success we surface the mint + signature so the user can copy
  // the explorer link / share the launch. Reset on the next submit.
  const [success, setSuccess] = useState<{
    mint: string;
    signature: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  function handleImageFile(file: File) {
    if (!file.type.startsWith("image/")) {
      setError("Image must be a PNG, JPG, or GIF.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Image must be under 5MB.");
      return;
    }
    setImageFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImageDataUrl(reader.result);
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  }

  // Form validation — gates the submit button so users see why the
  // CTA stays disabled instead of submitting bad input and getting
  // server-side errors back.
  const tickerValid = TICKER_REGEX.test(ticker);
  const nameValid = name.trim().length >= 2 && name.trim().length <= 32;
  const taglineValid = tagline.trim().length >= 4;
  const firstBuyNum = firstBuy === "" ? null : Number(firstBuy);
  const firstBuyValid =
    firstBuyNum === null ||
    (Number.isFinite(firstBuyNum) && firstBuyNum >= 0 && firstBuyNum <= 100);
  const valid = nameValid && tickerValid && taglineValid && firstBuyValid;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    // Config gate — when the sigma program env vars aren't set the
    // launchpad simply can't accept writes. Surface the missing
    // keys so the dev sees what to fix; bail without trying to
    // connect (a wallet doesn't help when there's no program to
    // call).
    if (!sigma.configured) {
      setError(
        `Launchpad not configured in this environment. Set ${sigma.missingEnvKeys.join(
          ", "
        )} in .env, then restart.`
      );
      return;
    }
    // Wallet gate — if the user clicks the disabled CTA without a
    // connected wallet, pop the Privy connect flow. We don't proceed
    // with the rest of the submit; the user will click again once
    // the wallet shows up.
    if (!sigma.ready) {
      try {
        await sigma.connect();
      } catch (err) {
        setError(
          err instanceof Error
            ? `Wallet connect failed: ${err.message}`
            : "Wallet connect failed."
        );
      }
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);
    setCurrentStep(null);
    try {
      const result = await runFairLaunchPipeline(
        {
          name: name.trim(),
          ticker: ticker.toUpperCase(),
          tagline: tagline.trim(),
          description: description.trim(),
          image: imageFile,
          socials: {
            twitter: twitter.trim() || undefined,
            telegram: telegram.trim() || undefined,
            website: website.trim() || undefined,
          },
          firstBuySol: firstBuyNum ?? 0,
          kind: "FAIR_LAUNCH",
        },
        sigma,
        setCurrentStep
      );

      setSuccess({ mint: result.mint, signature: result.signature });

      // Let the parent know — they may want to optimistically refresh
      // their launches list. The pipeline finished successfully so
      // we don't gate on the callback's success.
      if (onSubmit) {
        try {
          await onSubmit({
            mint: result.mint,
            signature: result.signature,
            name: name.trim(),
            ticker: ticker.toUpperCase(),
            tagline: tagline.trim(),
            description: description.trim(),
            imageUrl: result.imageUrl,
            socials: {
              twitter: twitter.trim() || undefined,
              telegram: telegram.trim() || undefined,
              website: website.trim() || undefined,
            },
            firstBuySol: firstBuyNum ?? 0,
          });
        } catch (cbErr) {
          // Don't surface parent callback errors as launch failures
          // — the launch already confirmed on-chain. Just log.
          // eslint-disable-next-line no-console
          console.warn("[FairLaunchCreateForm] onSubmit callback threw:", cbErr);
        }
      }

      // Auto-hide success banner after a beat so the form is reusable.
      setTimeout(() => setSuccess(null), 8000);
      // Reset most fields. Keep description so users can iterate on
      // the same vibe for a second launch without re-typing.
      setName("");
      setTicker("");
      setTagline("");
      setImageDataUrl(null);
      setImageFile(null);
      setFirstBuy("");
    } catch (err) {
      // PipelineError carries enough context to render a useful
      // message that points at WHICH step failed.
      if (err instanceof PipelineError) {
        setError(
          `${describeStep(err.step).replace(/…$/, "")} — ${err.message}`
        );
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Launch failed.");
      }
    } finally {
      setSubmitting(false);
      setCurrentStep(null);
    }
  }

  return (
    // Two-column layout on lg+ — form on the left, LaunchPreview on
    // the right. Mirrors Pump.fun's "Create new coin" reference
    // (image 1) where the right column shows "A preview of how the
    // coin will look like." We render the preview live as the user
    // types so they see the launched card materialize in real-time.
    // Stacks vertically below lg so mobile still works.
    <div className="lg:grid lg:grid-cols-[1fr,300px] lg:gap-3 lg:items-start">
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden"
      >
        <header className="px-4 pt-3.5 pb-2 border-b border-ink-700/70">
        <div className="flex items-center gap-2">
          <span
            className="inline-flex items-center justify-center h-7 w-7 rounded-full bg-green-500/15 border border-green-400/40 shrink-0"
            aria-hidden
          >
            <Rocket
              size={14}
              className="text-green-300"
              strokeWidth={2}
              style={{ filter: "drop-shadow(0 0 4px rgba(74,222,128,0.6))" }}
            />
          </span>
          <div>
            <h2 className="text-[14px] font-extrabold text-white tracking-tight leading-tight">
              Launch a Fair Launch token
            </h2>
            <p className="text-[10px] text-ink-400 leading-tight">
              No creation fee · 2% trade fee · graduates at ~$100K MC
            </p>
          </div>
        </div>
      </header>

      <div className="p-4 grid grid-cols-1 sm:grid-cols-[140px,1fr] gap-4">
        {/* LEFT — image uploader. Square 140×140 tile with drag-drop
            or click-to-upload. Shows a faint placeholder with the
            "Add token graphic" copy when empty. */}
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (file) handleImageFile(file);
            }}
            className={cn(
              "relative h-[140px] w-[140px] rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-1 transition-all overflow-hidden",
              imageDataUrl
                ? "border-green-400/55 bg-ink-950"
                : "border-ink-700 bg-ink-950/60 hover:border-white/30 hover:bg-ink-900"
            )}
            aria-label={imageDataUrl ? "Change token graphic" : "Add token graphic"}
          >
            {imageDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imageDataUrl}
                alt=""
                aria-hidden
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              <>
                <Camera size={20} className="text-ink-400" />
                <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-400">
                  Add graphic
                </span>
                <span className="text-[9px] text-ink-500">PNG · JPG · GIF</span>
              </>
            )}
            {imageDataUrl && (
              <span className="absolute top-1 right-1 inline-flex items-center justify-center h-5 w-5 rounded-full bg-black/70 backdrop-blur text-green-300">
                <Check size={12} />
              </span>
            )}
          </button>
          {imageDataUrl && (
            <button
              type="button"
              onClick={() => {
                setImageDataUrl(null);
                setImageFile(null);
              }}
              className="text-[10px] text-ink-400 hover:text-white transition inline-flex items-center gap-1"
            >
              <X size={10} /> Remove
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleImageFile(file);
              e.currentTarget.value = "";
            }}
          />
        </div>

        {/* RIGHT — text fields */}
        <div className="space-y-2.5">
          <div className="grid grid-cols-[1fr,120px] gap-2">
            <LabeledInput
              id="lf-name"
              label="Name"
              value={name}
              onChange={setName}
              placeholder="Sigma Reserve"
              maxLength={32}
              valid={!name || nameValid}
            />
            <LabeledInput
              id="lf-ticker"
              label="Ticker"
              value={ticker}
              onChange={(v) => setTicker(v.toUpperCase().slice(0, 6))}
              placeholder="SIGMA"
              maxLength={6}
              valid={!ticker || tickerValid}
              mono
            />
          </div>
          <LabeledInput
            id="lf-tagline"
            label="Tagline"
            value={tagline}
            onChange={setTagline}
            placeholder="One-line pitch that lands the vibe."
            maxLength={80}
            valid={!tagline || taglineValid}
          />
          <LabeledTextarea
            id="lf-description"
            label="Description"
            value={description}
            onChange={setDescription}
            placeholder="Long-form story shown on the right rail. Why this token, who's behind it, what's the plan."
            maxLength={400}
            rows={3}
          />
        </div>
      </div>

      {/* Socials row — three pill inputs side-by-side. Each one
          starts with its icon prefix so the affordance reads as a
          "type a URL" surface, not free text. */}
      <div className="px-4 pb-3">
        <div className="text-[10px] uppercase font-extrabold tracking-wider text-ink-300 mb-1.5">
          Socials (optional)
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <PrefixedInput
            icon={<Twitter size={12} />}
            value={twitter}
            onChange={setTwitter}
            placeholder="twitter.com/yourtoken"
            aria-label="Twitter URL"
          />
          <PrefixedInput
            icon={<Send size={12} />}
            value={telegram}
            onChange={setTelegram}
            placeholder="t.me/yourtoken"
            aria-label="Telegram URL"
          />
          <PrefixedInput
            icon={<Globe2 size={12} />}
            value={website}
            onChange={setWebsite}
            placeholder="yourtoken.fun"
            aria-label="Website URL"
          />
        </div>
      </div>

      {/* Optional first-buy SOL — atomic with the create tx. Sigma-
          green-accented input so it reads as the "lock in your
          allocation" step (Pump.fun's same affordance). */}
      <div className="px-4 pb-3">
        <div className="rounded-xl border border-green-400/30 bg-green-500/[0.04] p-3 flex items-center gap-3">
          <span
            className="h-9 w-9 rounded-full inline-flex items-center justify-center bg-green-500/15 border border-green-400/45 shrink-0"
            aria-hidden
          >
            <Coins size={14} className="text-green-300" />
          </span>
          <div className="flex-1 min-w-0">
            <label
              htmlFor="lf-firstbuy"
              className="block text-[11px] font-extrabold text-white"
            >
              Atomic first buy (optional)
            </label>
            <p className="text-[10px] text-ink-400 leading-snug">
              Buy your own tokens in the same transaction that creates the
              market. Locks in a creator allocation at the lowest possible
              entry. Max 100 SOL.
            </p>
          </div>
          <div className="relative shrink-0 w-[120px]">
            <input
              id="lf-firstbuy"
              type="text"
              inputMode="decimal"
              value={firstBuy}
              onChange={(e) => setFirstBuy(e.target.value)}
              placeholder="0.5"
              className={cn(
                "w-full h-10 rounded-lg bg-ink-950 border px-3 pr-10 text-[13px] font-extrabold tabular-nums text-white text-right focus:outline-none transition-colors",
                firstBuyValid
                  ? "border-ink-700 focus:border-green-400/60"
                  : "border-rose-400/55"
              )}
            />
            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-ink-400 uppercase tracking-wider pointer-events-none">
              SOL
            </span>
          </div>
        </div>
      </div>

      {/* Footer — error / success banners + primary CTA. */}
      <div className="px-4 pb-4 space-y-2">
        {error && (
          <div className="rounded-lg border border-rose-400/45 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200 font-bold">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-lg border border-green-400/55 bg-green-500/15 px-3 py-2 text-[11px] text-green-200 font-bold space-y-1">
            <div className="inline-flex items-center gap-1.5">
              <Check size={12} />
              Launch confirmed on-chain.
            </div>
            {/* Mint + tx — copy-able so the user can share the launch
                or check the explorer. Keeping the data here also gives
                a visible "the create actually landed" proof, distinct
                from the optimistic banner the prior version showed. */}
            <div className="text-[10px] font-mono text-green-100/90 break-all">
              mint: {success.mint}
            </div>
            <div className="text-[10px] font-mono text-green-100/90 break-all">
              tx: {success.signature}
            </div>
          </div>
        )}
        {submitting && currentStep && (
          <div className="rounded-lg border border-green-400/30 bg-green-500/[0.06] px-3 py-2 text-[11px] text-green-200 font-bold inline-flex items-center gap-2">
            <Loader2 size={12} className="animate-spin" />
            {describeStep(currentStep)}
          </div>
        )}
        <button
          type="submit"
          disabled={!valid || submitting || !sigma.configured}
          className={cn(
            "w-full h-11 rounded-xl text-[13px] font-extrabold uppercase tracking-wider transition-all duration-150 inline-flex items-center justify-center gap-1.5 active:scale-[0.99]",
            // Four-state CTA appearance:
            //   • not configured → amber "Launchpad not configured"
            //     (deploy hasn't happened; wallet won't help)
            //   • not valid → ink-800 disabled
            //   • valid + wallet not ready → blue "Connect wallet"
            //   • valid + wallet ready → primary green "Launch token"
            submitting
              ? "bg-ink-800 text-ink-500 cursor-not-allowed"
              : !sigma.configured
                ? "bg-amber-500/15 border border-amber-400/55 text-amber-200 cursor-not-allowed"
                : !valid
                  ? "bg-ink-800 text-ink-500 cursor-not-allowed"
                  : !sigma.ready
                    ? "bg-blue-500 hover:bg-blue-400 text-white hover:-translate-y-px shadow-[0_8px_24px_-10px_rgba(59,130,246,0.55)]"
                    : "bg-green-500 hover:bg-green-400 text-black hover:-translate-y-px shadow-[0_8px_24px_-10px_rgba(74,222,128,0.55)]"
          )}
        >
          {submitting ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              {currentStep ? describeStep(currentStep) : "Preparing launch…"}
            </>
          ) : !sigma.configured ? (
            <>
              <Rocket size={14} />
              Launchpad not configured
            </>
          ) : !sigma.ready ? (
            <>
              <Wallet size={14} />
              Connect Sigma wallet
            </>
          ) : (
            <>
              <Rocket size={14} />
              Launch token
            </>
          )}
        </button>
        {!sigma.configured && (
          <p className="text-[10px] text-amber-300/90 text-center leading-snug">
            Missing env: {sigma.missingEnvKeys.join(", ")}. Fill in
            and restart to enable launches.
          </p>
        )}
        <p className="text-[10px] text-ink-500 text-center leading-snug">
          Mint is reserved from the pre-grinded{" "}
          <code className="text-ink-300">sigma</code>-suffix pool before
          submission. No creation fee — only the 2% trade fee post-launch.
        </p>
      </div>
    </form>
      {/* Live preview side panel — lg+ only. Sticky inside the
          two-column grid so it stays in view as the user scrolls
          the form fields. */}
      <aside className="hidden lg:block lg:sticky lg:top-32 mt-3 lg:mt-0">
        <LaunchPreview
          name={name}
          ticker={ticker}
          tagline={tagline}
          imageDataUrl={imageDataUrl}
          kind="FAIR_LAUNCH"
        />
      </aside>
    </div>
  );
}

/* ── Reusable field primitives ───────────────────────────────── */

function LabeledInput({
  id,
  label,
  value,
  onChange,
  placeholder,
  maxLength,
  valid,
  mono,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  maxLength?: number;
  valid?: boolean;
  mono?: boolean;
}) {
  return (
    <div className="space-y-1">
      <label
        htmlFor={id}
        className="block text-[10px] uppercase font-extrabold tracking-wider text-ink-300"
      >
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        className={cn(
          "w-full h-9 rounded-lg bg-ink-950 border px-3 text-[12px] text-white focus:outline-none transition-colors placeholder:text-ink-500",
          valid === false
            ? "border-rose-400/55"
            : "border-ink-700 focus:border-green-400/60",
          mono && "font-mono tabular-nums uppercase"
        )}
      />
    </div>
  );
}

function LabeledTextarea({
  id,
  label,
  value,
  onChange,
  placeholder,
  maxLength,
  rows,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  maxLength?: number;
  rows?: number;
}) {
  return (
    <div className="space-y-1">
      <label
        htmlFor={id}
        className="block text-[10px] uppercase font-extrabold tracking-wider text-ink-300"
      >
        {label}
        {maxLength && (
          <span className="ml-1.5 text-ink-500 tabular-nums normal-case font-bold">
            {value.length}/{maxLength}
          </span>
        )}
      </label>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        rows={rows ?? 3}
        className="w-full rounded-lg bg-ink-950 border border-ink-700 px-3 py-2 text-[12px] text-white focus:outline-none focus:border-green-400/60 transition-colors placeholder:text-ink-500 resize-none"
      />
    </div>
  );
}

function PrefixedInput({
  icon,
  value,
  onChange,
  placeholder,
  "aria-label": ariaLabel,
}: {
  icon: React.ReactNode;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  "aria-label": string;
}) {
  return (
    <div className="flex items-center gap-1.5 px-2.5 h-9 rounded-lg bg-ink-950 border border-ink-700 focus-within:border-green-400/60 transition-colors">
      <span className="text-ink-400 shrink-0">{icon}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="flex-1 bg-transparent text-[11px] text-white placeholder:text-ink-500 focus:outline-none"
      />
    </div>
  );
}

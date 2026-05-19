"use client";

// CreateSigmaPresaleForm — Sigma Presale creation flow as an inline
// form (formerly a modal called CreateSigmaPresaleModal; the modal
// chrome was removed when /presale became its own dedicated page
// rather than a launchpad sub-flow).
//
// Why a separate page:
//   • Sigma Presale and Sigma Launchpad (fair launch) are two
//     distinct products, not two modes of the same launchpad. They
//     have different economics (3 SOL fee vs none, 1000 SOL vs 116
//     SOL graduation, locked LP vs auto-LP), different audiences
//     (project-grade raises vs casual community launches), and
//     should have their own discovery feeds + creation surfaces.
//   • Putting them on separate routes (/launchpad vs /presale)
//     makes the nav model explicit and keeps each page focused on
//     one product's mental model.
//
// Drives `runFairLaunchPipeline` with `kind: "PUMP_MAX"` — same
// orchestrator the Fair Launch form uses. The `PUMP_MAX` kind
// string is the on-chain / DB enum value (it maps 1:1 to the
// Anchor `create_pump_max` instruction) and is intentionally
// preserved so we don't break the backend contract during the
// frontend rebrand. The pipeline routes the on-chain call to
// `createPumpMax` automatically (no firstBuySol arg; Sigma
// Presales accumulate contributions via subsequent `buy` calls).
//
// Rendered inside LaunchCreateModal when the user opens the
// Presale tab's create flow on /launchpad. Reuses the same visual
// idiom as FairLaunchCreateForm so the two creation flows feel
// like siblings within the unified launchpad surface.

import { useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Check,
  Coins,
  Flame,
  Globe2,
  Info,
  Loader2,
  Rocket,
  Send,
  Twitter,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useSigma } from "@/lib/solana/useSigma";
import {
  describeStep,
  PipelineError,
  runFairLaunchPipeline,
  type LaunchPipelineStep,
} from "@/lib/solana/launchPipeline";
import { LaunchPreview } from "./LaunchPreview";

/** Payload emitted to the parent after a successful Sigma Presale
 *  launch. Same shape as FairLaunchSubmitPayload but with kind
 *  locked to PUMP_MAX (the on-chain enum value) and no firstBuySol
 *  (presales don't atomically buy). */
export interface SigmaPresaleSubmitPayload {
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
}

interface CreateSigmaPresaleFormProps {
  /** Optional success callback — parents that want to optimistically
   *  insert the new presale into their list can hook here. */
  onSubmit?: (payload: SigmaPresaleSubmitPayload) => Promise<void> | void;
}

const TICKER_REGEX = /^[A-Z0-9]{3,6}$/;

export function CreateSigmaPresaleForm({
  onSubmit,
}: CreateSigmaPresaleFormProps) {
  const sigma = useSigma();

  const [name, setName] = useState("");
  const [ticker, setTicker] = useState("");
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");
  const [website, setWebsite] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  // Explicit acknowledgement that the 3 SOL fee is non-refundable.
  // Sigma Presale is a "you're committing capital" surface, so we
  // gate the submit on a checkbox so users can't whiff and lose 3 SOL.
  const [acknowledgeFee, setAcknowledgeFee] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [currentStep, setCurrentStep] = useState<LaunchPipelineStep | null>(
    null
  );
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

  const tickerValid = TICKER_REGEX.test(ticker);
  const nameValid = name.trim().length >= 2 && name.trim().length <= 32;
  const taglineValid = tagline.trim().length >= 4;
  const valid = nameValid && tickerValid && taglineValid && acknowledgeFee;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    if (!sigma.configured) {
      setError(
        `Launchpad not configured in this environment. Set ${sigma.missingEnvKeys.join(
          ", "
        )} in .env, then restart.`
      );
      return;
    }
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
          // Sigma Presale creates have no atomic first buy — the
          // on-chain create_pump_max ix doesn't accept a firstBuySol
          // arg. We still pass 0 here for shape uniformity; the
          // pipeline ignores it when kind === "PUMP_MAX". The
          // PUMP_MAX enum value is preserved as the on-chain ↔ DB
          // contract — only the user-facing branding rebranded.
          firstBuySol: 0,
          kind: "PUMP_MAX",
        },
        sigma,
        setCurrentStep
      );
      setSuccess({ mint: result.mint, signature: result.signature });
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
          });
        } catch (cbErr) {
          // Don't surface parent callback errors as launch failures —
          // the on-chain create already confirmed.
          // eslint-disable-next-line no-console
          console.warn("[CreateSigmaPresaleForm] onSubmit callback threw:", cbErr);
        }
      }
      // Auto-clear the success banner after a beat so the form is
      // immediately reusable. Form fields reset alongside it so the
      // creator can start a second presale from the same surface
      // without manually clearing each input.
      setTimeout(() => {
        setSuccess(null);
        resetForm();
      }, 6000);
    } catch (err) {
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

  function resetForm() {
    setName("");
    setTicker("");
    setTagline("");
    setDescription("");
    setTwitter("");
    setTelegram("");
    setWebsite("");
    setImageDataUrl(null);
    setImageFile(null);
    setAcknowledgeFee(false);
    setError(null);
  }

  return (
    // Two-column layout on lg+ — form on the left, LaunchPreview on
    // the right. Matches FairLaunchCreateForm's shape so the two
    // creation surfaces feel like siblings. Stacks vertically below
    // lg for mobile.
    <div
      aria-labelledby="create-sigma-presale-title"
      className="lg:grid lg:grid-cols-[1fr,300px] lg:gap-3 lg:items-start"
    >
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden"
      >
        <header className="px-4 pt-3.5 pb-2 border-b border-ink-700/70 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="inline-flex items-center justify-center h-8 w-8 rounded-full bg-green-500/15 border border-green-400/40 shrink-0"
              aria-hidden
            >
              <Flame
                size={16}
                className="text-green-300"
                strokeWidth={2}
                style={{ filter: "drop-shadow(0 0 4px rgba(74,222,128,0.6))" }}
              />
            </span>
            <div>
              <h2
                id="create-sigma-presale-title"
                className="text-[15px] font-extrabold text-white tracking-tight leading-tight"
              >
                Start a Sigma Presale
              </h2>
              <p className="text-[10px] text-ink-400 leading-tight">
                3 SOL creation fee · 1000 SOL graduation · 10 / 21 / 69 split
              </p>
            </div>
          </div>
        </header>

        <div className="p-4 space-y-4">
          {/* Image + identity row — same layout as the inline fair
              launch form so users recognize the pattern. */}
          <div className="grid grid-cols-1 sm:grid-cols-[140px,1fr] gap-4">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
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
                aria-label={
                  imageDataUrl ? "Change token graphic" : "Add token graphic"
                }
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
                    <span className="text-[9px] text-ink-500">
                      PNG · JPG · GIF
                    </span>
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

            <div className="space-y-2.5">
              <div className="grid grid-cols-[1fr,120px] gap-2">
                <Field
                  id="pm-name"
                  label="Name"
                  value={name}
                  onChange={setName}
                  placeholder="Raken Protocol"
                  maxLength={32}
                  valid={!name || nameValid}
                />
                <Field
                  id="pm-ticker"
                  label="Ticker"
                  value={ticker}
                  onChange={(v) =>
                    setTicker(v.toUpperCase().slice(0, 6))
                  }
                  placeholder="RAKEN"
                  maxLength={6}
                  valid={!ticker || tickerValid}
                  mono
                />
              </div>
              <Field
                id="pm-tagline"
                label="Tagline"
                value={tagline}
                onChange={setTagline}
                placeholder="One-line elevator pitch."
                maxLength={80}
                valid={!tagline || taglineValid}
              />
              <Textarea
                id="pm-description"
                label="Description"
                value={description}
                onChange={setDescription}
                placeholder="Long-form pitch shown on the right rail. Who's behind it, what's the plan, why this raise."
                maxLength={400}
                rows={3}
              />
            </div>
          </div>

          {/* Socials row — same three-pill layout as the inline form. */}
          <div>
            <div className="text-[10px] uppercase font-extrabold tracking-wider text-ink-300 mb-1.5">
              Socials (optional)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <PrefixInput
                icon={<Twitter size={12} />}
                value={twitter}
                onChange={setTwitter}
                placeholder="twitter.com/yourproject"
                ariaLabel="Twitter URL"
              />
              <PrefixInput
                icon={<Send size={12} />}
                value={telegram}
                onChange={setTelegram}
                placeholder="t.me/yourproject"
                ariaLabel="Telegram URL"
              />
              <PrefixInput
                icon={<Globe2 size={12} />}
                value={website}
                onChange={setWebsite}
                placeholder="yourproject.fun"
                ariaLabel="Website URL"
              />
            </div>
          </div>

          {/* Fee + graduation summary. Two-row plate so the
              economics of the launch are visible at a glance —
              this is what differentiates Sigma Presale from Fair
              Launch and the user shouldn't have to leave to a
              docs link to read them. */}
          <div className="rounded-xl border border-green-400/30 bg-green-500/[0.05] p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center h-7 w-7 rounded-full bg-green-500/15 border border-green-400/45 shrink-0">
                <Coins size={13} className="text-green-300" />
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-[11px] font-extrabold text-white">
                  Creation fee
                </div>
                <p className="text-[10px] text-ink-400 leading-snug">
                  3 SOL paid to the platform treasury at create-time.
                  Non-refundable — the curve goes live regardless of
                  whether it eventually graduates.
                </p>
              </div>
              <span className="text-[14px] font-extrabold tabular-nums text-green-300 shrink-0">
                3 SOL
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center h-7 w-7 rounded-full bg-green-500/15 border border-green-400/45 shrink-0">
                <Rocket size={13} className="text-green-300" />
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-[11px] font-extrabold text-white">
                  Graduation target
                </div>
                <p className="text-[10px] text-ink-400 leading-snug">
                  When the curve fills at 1000 SOL, liquidity locks
                  automatically. Split is 10% platform / 21% creator
                  / 69% locked LP.
                </p>
              </div>
              <span className="text-[14px] font-extrabold tabular-nums text-green-300 shrink-0">
                1000 SOL
              </span>
            </div>
          </div>

          {/* Acknowledge checkbox — required to enable submit. The
              fee is real money so we force a deliberate ack. */}
          <label className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-ink-950 border border-ink-700 cursor-pointer hover:border-white/30 transition">
            <input
              type="checkbox"
              checked={acknowledgeFee}
              onChange={(e) => setAcknowledgeFee(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-green-500 cursor-pointer"
            />
            <span className="text-[11px] text-ink-200 leading-snug">
              I understand the{" "}
              <span className="font-extrabold text-white">
                3 SOL creation fee is non-refundable
              </span>{" "}
              and that this launch is irreversible once on-chain.
            </span>
          </label>

          {error && (
            <div className="rounded-lg border border-rose-400/45 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200 font-bold inline-flex items-start gap-1.5">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {success && (
            <div className="rounded-lg border border-green-400/55 bg-green-500/15 px-3 py-2 text-[11px] text-green-200 font-bold space-y-1">
              <div className="inline-flex items-center gap-1.5">
                <Check size={12} />
                Presale launched. Curve is live.
              </div>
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
                <Flame size={14} />
                Launchpad not configured
              </>
            ) : !sigma.ready ? (
              <>
                <Wallet size={14} />
                Connect Sigma wallet
              </>
            ) : (
              <>
                <Flame size={14} />
                Start presale (3 SOL)
              </>
            )}
          </button>
          {!sigma.configured && (
            <p className="text-[10px] text-amber-300/90 text-center leading-snug">
              Missing env: {sigma.missingEnvKeys.join(", ")}.
            </p>
          )}
          <p className="text-[10px] text-ink-500 text-center leading-snug inline-flex items-center justify-center gap-1">
            <Info size={10} />
            Sigma mint reserved from the pre-grinded pool before submission.
          </p>
        </div>
      </form>
      {/* Live preview side panel — lg+ only. Mirrors the Fair
          Launch form's preview pattern. Renders the PRESALE
          variant (green pill, curve-fill bar) so creators see the
          presale-specific card chrome materialize as they type. */}
      <aside className="hidden lg:block lg:sticky lg:top-32 mt-3 lg:mt-0">
        <LaunchPreview
          name={name}
          ticker={ticker}
          tagline={tagline}
          imageDataUrl={imageDataUrl}
          kind="PUMP_MAX"
        />
      </aside>
    </div>
  );
}

/* ── Reusable field primitives (local — same shape as the inline
   FairLaunchCreateForm form fields, but kept separate to avoid a
   cross-import that would couple the two surfaces). ─────────── */

function Field({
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

function Textarea({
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

function PrefixInput({
  icon,
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  icon: React.ReactNode;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  ariaLabel: string;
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

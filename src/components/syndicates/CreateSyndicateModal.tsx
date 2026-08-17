"use client";

// CreateSyndicateModal — the 3-step Create Syndicate flow, mirroring
// PostBountyModal exactly (the canonical house create modal; the auction
// create mirrors it too): fixed overlay + ink-800 panel + Stepper pill +
// footer Back/Continue, pure derived-boolean validation, dirty-close
// guard sheet, Escape + body scroll lock.
//
//   Step 1 · Identity — name, tagline, graphic (procedural motif + hue,
//            the Communities-native art system; live square preview).
//   Step 2 · Crew — pick 2–7 OTHER Verified Badge holders (you are the
//            founder, so the syndicate lands at 3–8 members total). The
//            picker only offers gold-check carriers, which is what
//            enforces the verified-only rule. Grammar from the Group DM
//            picker (NewMessageModal): search pill, avatar rows, check
//            circles, selected chips.
//   Step 3 · Review — final card + roster, then create.
//
// No API yet: the created syndicate persists to localStorage (see
// lib/syndicates/store.ts) and enters the board through onCreated.
// TODO: swap for POST /api/syndicates when the model lands.

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Crown,
  Search,
  Swords,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { DEMO_MODE } from "@/lib/demoMode";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { CommunityArt } from "@/components/communities/CommunityArt";
import type { ArtMotif } from "@/lib/communities/demo";
import {
  SYNDICATE_MAX_MEMBERS,
  SYNDICATE_MIN_MEMBERS,
  VERIFIED_POOL,
  type SyndicateVM,
  type VerifiedUserVM,
} from "@/lib/syndicates/demo";
import { saveLocalSyndicate } from "@/lib/syndicates/store";

const FIELD =
  "h-11 w-full rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-sm text-white placeholder:text-ink-500 transition-colors focus:border-green-400/50 focus:outline-none";
const LABEL =
  "mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-400";

const NAME_MAX = 32;
const TAGLINE_MAX = 60;
// You (the creator) always count as the first member.
const MAX_OTHERS = SYNDICATE_MAX_MEMBERS - 1;
const MIN_OTHERS = SYNDICATE_MIN_MEMBERS - 1;

const MOTIFS: { key: ArtMotif; label: string }[] = [
  { key: "sigma", label: "Sigma" },
  { key: "wave", label: "Wave" },
  { key: "candles", label: "Candles" },
  { key: "gems", label: "Gems" },
  { key: "rings", label: "Rings" },
  { key: "grid", label: "Grid" },
  { key: "pixels", label: "Pixels" },
];

// House hue range (greens, 120–165) — same family demoExtrasFor derives.
const HUES = [120, 135, 145, 155, 165];

function Stepper({ step }: { step: 1 | 2 | 3 }) {
  const items = [
    { n: 1 as const, label: "Identity" },
    { n: 2 as const, label: "Crew" },
    { n: 3 as const, label: "Review" },
  ];
  return (
    <div className="inline-flex items-center gap-1 rounded-full border border-ink-700 bg-ink-900 p-1">
      {items.map((it) => {
        const active = it.n === step;
        return (
          <span
            key={it.n}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-extrabold uppercase tracking-wide",
              active
                ? "bg-green-500/15 text-green-300 ring-1 ring-inset ring-green-400/40"
                : "text-ink-500"
            )}
          >
            <span
              className={cn(
                "grid h-4 w-4 place-items-center rounded-full text-[9px]",
                active ? "bg-green-500 text-black" : "bg-ink-700 text-ink-300"
              )}
            >
              {it.n}
            </span>
            {it.label}
          </span>
        );
      })}
    </div>
  );
}

export function CreateSyndicateModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (s: SyndicateVM) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [motif, setMotif] = useState<ArtMotif>("sigma");
  const [hue, setHue] = useState(145);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<VerifiedUserVM[]>([]);
  const [confirmClose, setConfirmClose] = useState(false);
  const [done, setDone] = useState(false);

  const isDirty =
    name.trim() !== "" || tagline.trim() !== "" || selected.length > 0;

  // Body scroll lock + Escape (PostBountyModal recipe). Escape backs out
  // of the confirm sheet first; a finished flow just closes.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const attemptClose = () => {
    if (done) return onClose();
    if (isDirty) setConfirmClose(true);
    else onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirmClose) setConfirmClose(false);
      else if (done) onClose();
      else if (isDirty) setConfirmClose(true);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmClose, done, isDirty, onClose]);

  const step1Valid = name.trim().length >= 3 && tagline.trim().length >= 3;
  const step2Valid =
    selected.length >= MIN_OTHERS && selected.length <= MAX_OTHERS;

  const artSeed = (name.trim() || "SYNDICATE").toUpperCase();

  const norm = q.trim().toLowerCase();
  // The demo cast may only surface under DEMO_MODE (or in `next dev`,
  // where the /preview design-review route lives) — a flag-off production
  // render must never offer invented people. Until a real verified-user
  // search API exists, the flag-off picker is honestly empty.
  const offerPool =
    DEMO_MODE || process.env.NODE_ENV === "development" ? VERIFIED_POOL : [];
  const pool = useMemo(
    () =>
      offerPool.filter(
        (u) =>
          !norm ||
          u.handle.toLowerCase().includes(norm) ||
          u.displayName.toLowerCase().includes(norm)
      ),
    [offerPool, norm]
  );

  const isSelected = (u: VerifiedUserVM) =>
    selected.some((s) => s.handle === u.handle);
  const atCap = selected.length >= MAX_OTHERS;

  const toggle = (u: VerifiedUserVM) => {
    setSelected((prev) => {
      const has = prev.some((s) => s.handle === u.handle);
      if (has) return prev.filter((s) => s.handle !== u.handle);
      if (prev.length >= MAX_OTHERS) return prev;
      return [...prev, u];
    });
  };

  const create = () => {
    const id = `syn-local-${artSeed.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
    const vm: SyndicateVM = {
      id,
      name: name.trim(),
      tagline: tagline.trim(),
      artSeed,
      motif,
      hue,
      // A brand-new syndicate has no PnL history — it starts honest at $0
      // and earns its rank; the board wears a NEW chip instead of a fake
      // number.
      pnl7dUsd: 0,
      pnl7dPct: 0,
      members: [
        { handle: "you", displayName: "You", avatarUrl: null, founder: true },
        ...selected.map((u) => ({
          handle: u.handle,
          displayName: u.displayName,
          avatarUrl: u.avatarUrl,
        })),
      ],
      ageDays: 0,
      isLocal: true,
    };
    saveLocalSyndicate(vm);
    onCreated(vm);
    setDone(true);
  };

  const memberTotal = selected.length + 1;

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center px-4 py-6">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={attemptClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Create Syndicate"
        className="relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]"
      >
        {/* Header — wraps under ~500px so the ✕ never clips off. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-ink-700 px-5 py-4">
          <h3 className="text-base font-bold uppercase tracking-wide text-white">
            Create Syndicate
          </h3>
          {!done && <Stepper step={step} />}
          <button
            type="button"
            onClick={attemptClose}
            aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-ink-700 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {done ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <CheckCircle2 size={40} className="text-green-400" />
              <div className="text-[15px] font-extrabold text-white">
                {name.trim()} is live
              </div>
              <p className="max-w-[36ch] text-[12.5px] leading-relaxed text-ink-400">
                Your syndicate is on the board with {memberTotal} members. Its
                7-day PnL starts counting now — climb.
              </p>
            </div>
          ) : step === 1 ? (
            <div className="space-y-4">
              <div>
                <label className={LABEL} htmlFor="syn-name">
                  Syndicate name
                  <span className="ml-auto font-semibold normal-case tracking-normal text-ink-500">
                    {name.length}/{NAME_MAX}
                  </span>
                </label>
                <input
                  id="syn-name"
                  value={name}
                  onChange={(e) => setName(e.target.value.slice(0, NAME_MAX))}
                  placeholder="e.g. Midas Protocol"
                  className={FIELD}
                  // eslint-disable-next-line jsx-a11y/no-autofocus -- opening
                  // a create dialog IS the request to type (PostBountyModal
                  // precedent); without it, Tab starts in the obscured page.
                  autoFocus
                />
              </div>
              <div>
                <label className={LABEL} htmlFor="syn-tagline">
                  Tagline
                  <span className="ml-auto font-semibold normal-case tracking-normal text-ink-500">
                    {tagline.length}/{TAGLINE_MAX}
                  </span>
                </label>
                <input
                  id="syn-tagline"
                  value={tagline}
                  onChange={(e) =>
                    setTagline(e.target.value.slice(0, TAGLINE_MAX))
                  }
                  placeholder="One line of intent — what does this crew do?"
                  className={FIELD}
                />
              </div>

              {/* Graphic — procedural motif + hue with live preview */}
              <div>
                <span className={LABEL}>Graphic</span>
                <div className="flex gap-3.5">
                  <span className="relative block h-[132px] w-[132px] shrink-0 overflow-hidden rounded-xl border border-ink-700 bg-black">
                    <CommunityArt
                      ticker={artSeed}
                      motif={motif}
                      hue={hue}
                      imageUrl={null}
                      tag="create"
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap gap-1 rounded-2xl border border-ink-700 bg-ink-850 p-1">
                      {MOTIFS.map((m) => (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => setMotif(m.key)}
                          aria-pressed={m.key === motif}
                          className={cn(
                            "h-8 rounded-xl px-2.5 text-[12px] font-bold transition",
                            m.key === motif
                              ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                              : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
                          )}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                    <div className="mt-2 flex items-center gap-1.5">
                      {HUES.map((h) => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => setHue(h)}
                          aria-label={`Hue ${h}`}
                          aria-pressed={h === hue}
                          className={cn(
                            "h-7 w-7 rounded-lg ring-1 ring-inset transition hover:-translate-y-px",
                            h === hue
                              ? "ring-2 ring-green-300"
                              : "ring-white/15"
                          )}
                          style={{ background: `hsl(${h},65%,38%)` }}
                        />
                      ))}
                    </div>
                    <p className="mt-2 text-[11px] leading-snug text-ink-500">
                      Seeded from your syndicate&apos;s name — every crew gets
                      a one-of-one mark.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          ) : step === 2 ? (
            <div className="space-y-3">
              {/* Roster meter */}
              <div className="flex items-center justify-between rounded-xl border border-ink-700 bg-ink-900/60 px-3.5 py-2.5">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-white">
                  <Users size={14} className="text-green-400" />
                  {memberTotal}/{SYNDICATE_MAX_MEMBERS} members
                </span>
                <span className="text-[10.5px] font-semibold text-ink-500">
                  you + at least {MIN_OTHERS} Verified Badge holders
                </span>
              </div>

              {/* You — the founder, locked in */}
              <div className="flex items-center gap-3 rounded-xl bg-green-500/[0.06] px-2.5 py-2">
                <Avatar src={null} alt="You" size={42} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 truncate text-[14px] font-bold text-white">
                    You
                    <Crown size={13} className="text-yellow-400" />
                  </span>
                  <span className="block truncate text-[12.5px] text-ink-400">
                    Syndicate founder
                  </span>
                </span>
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-green-400 bg-green-400 text-black">
                  <Check size={13} strokeWidth={3} />
                </span>
              </div>

              {/* Selected chips */}
              {selected.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selected.map((u) => (
                    <button
                      key={u.handle}
                      type="button"
                      onClick={() => toggle(u)}
                      className="inline-flex items-center gap-1 rounded-full bg-green-500/15 px-2 py-1 text-[12px] font-semibold text-green-200 ring-1 ring-inset ring-green-400/25 transition hover:bg-green-500/25"
                    >
                      @{u.handle}
                      <X size={11} />
                    </button>
                  ))}
                </div>
              )}

              {/* Search */}
              <div className="flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-3.5 transition-colors focus-within:border-green-400/45">
                <Search size={15} className="shrink-0 text-ink-500" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search Verified Badge holders…"
                  aria-label="Search Verified Badge holders"
                  className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none"
                />
              </div>

              {/* Verified pool */}
              <div>
                <div className="px-2 pb-1 pt-1 text-[10px] font-bold uppercase tracking-wider text-ink-500">
                  Verified Badge holders
                </div>
                <div className="space-y-0.5">
                  {pool.map((u) => {
                    const sel = isSelected(u);
                    const blocked = !sel && atCap;
                    return (
                      <button
                        key={u.handle}
                        type="button"
                        onClick={() => toggle(u)}
                        disabled={blocked}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.05] disabled:opacity-60",
                          sel && "bg-green-500/[0.06]"
                        )}
                      >
                        <Avatar src={u.avatarUrl} alt={u.displayName} size={42} />
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center truncate text-[14px] font-bold text-white">
                            {u.displayName}
                            <BadgeRow badges={u.badges} size={13} max={1} />
                          </span>
                          <span className="block truncate text-[12.5px] text-ink-400">
                            @{u.handle}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition",
                            sel
                              ? "border-green-400 bg-green-400 text-black"
                              : "border-ink-600"
                          )}
                        >
                          {sel && <Check size={13} strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })}
                  {pool.length === 0 && (
                    <p className="px-2.5 py-6 text-center text-[12.5px] text-ink-500">
                      {offerPool.length === 0
                        ? "Verified member search is coming online — no one to add yet."
                        : `No Verified Badge holder matches “${q.trim()}”.`}
                    </p>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* Step 3 — Review */
            <div className="space-y-4">
              <div className="flex gap-3.5">
                <span className="relative block h-[108px] w-[108px] shrink-0 overflow-hidden rounded-xl border border-ink-700 bg-black">
                  <CommunityArt
                    ticker={artSeed}
                    motif={motif}
                    hue={hue}
                    imageUrl={null}
                    tag="create"
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <Swords size={14} className="shrink-0 text-green-400" />
                    <span className="min-w-0 truncate text-[16px] font-extrabold tracking-tight text-white">
                      {name.trim()}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[12.5px] font-semibold text-ink-300">
                    {tagline.trim()}
                  </p>
                  <p className="mt-2 inline-flex items-center gap-1.5 text-[11.5px] font-bold tabular-nums text-ink-400">
                    <Users size={12} />
                    {memberTotal}/{SYNDICATE_MAX_MEMBERS} members · all
                    Verified
                  </p>
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-900/40 divide-y divide-ink-700/70">
                <div className="px-3.5 py-2 text-[10px] font-bold uppercase tracking-[0.16em] text-ink-500">
                  Roster
                </div>
                <div className="flex items-center gap-2.5 px-3.5 py-2">
                  <Avatar src={null} alt="You" size={28} />
                  <span className="flex-1 truncate text-[13px] font-bold text-white">
                    You
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-yellow-400">
                    <Crown size={11} /> Founder
                  </span>
                </div>
                {selected.map((u) => (
                  <div
                    key={u.handle}
                    className="flex items-center gap-2.5 px-3.5 py-2"
                  >
                    <Avatar src={u.avatarUrl} alt={u.displayName} size={28} />
                    <span className="min-w-0 flex-1 truncate text-[13px] font-bold text-white">
                      {u.displayName}
                      <span className="ml-1.5 font-semibold text-ink-500">
                        @{u.handle}
                      </span>
                    </span>
                    <BadgeRow badges={u.badges} size={12} max={1} />
                  </div>
                ))}
              </div>

              <p className="text-[11px] leading-snug text-ink-500">
                Your syndicate starts at $0 — combined 7-day PnL begins
                counting from the moment it goes live.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-ink-700 px-5 py-4">
          {done ? (
            <>
              <span />
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97]"
              >
                View leaderboard
              </button>
            </>
          ) : (
            <>
              {step > 1 ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-bold text-ink-300 transition hover:bg-ink-700 hover:text-white"
                >
                  <ArrowLeft size={15} />
                  Back
                </button>
              ) : (
                <span />
              )}
              {step === 1 && !step1Valid && (
                <p className="text-[11px] text-ink-500">
                  Name and tagline need at least 3 characters.
                </p>
              )}
              {step === 2 && !step2Valid && (
                <p className="text-[11px] text-ink-500">
                  Pick at least {MIN_OTHERS} Verified members.
                </p>
              )}
              {step < 3 ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                  disabled={step === 1 ? !step1Valid : !step2Valid}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
                >
                  Continue
                  <ArrowRight size={15} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={create}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97]"
                >
                  <Swords size={15} />
                  Create Syndicate
                </button>
              )}
            </>
          )}
        </div>

        {/* Dirty-close guard (in-modal alertdialog sheet). */}
        {confirmClose && (
          <div
            role="alertdialog"
            aria-label="Discard this syndicate?"
            className="absolute inset-0 z-10 grid place-items-center bg-black/85 p-4 backdrop-blur-sm"
          >
            <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-ink-600 bg-ink-900 shadow-2xl">
              <div className="px-4 py-3.5">
                <div className="text-[14px] font-bold text-white">
                  Discard this syndicate?
                </div>
                <p className="mt-1 text-[12px] leading-snug text-ink-400">
                  Your name, tagline and crew picks will be lost.
                </p>
              </div>
              <div className="divide-y divide-ink-700 border-t border-ink-700">
                <button
                  type="button"
                  onClick={onClose}
                  className="block w-full px-4 py-2.5 text-left text-[13px] font-bold text-rose-300 transition hover:bg-ink-800"
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClose(false)}
                  className="block w-full px-4 py-2.5 text-left text-[13px] font-bold text-white transition hover:bg-ink-800"
                  // eslint-disable-next-line jsx-a11y/no-autofocus -- the
                  // sheet covers the panel visually but not focus-wise;
                  // seat focus on the safe action (PostBountyModal
                  // precedent).
                  autoFocus
                >
                  Keep editing
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

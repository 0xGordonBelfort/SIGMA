"use client";

// CreateSyndicateModal — ONE clean screen (founder-simplified 2026-08-17:
// the original 3-step Identity/Crew/Review wizard is gone — "no
// unnecessary steps"). Name, tagline, an uploaded crew graphic (house
// ImageDropzone → /api/upload/syndicate-graphic; the old motif/hue
// procedural picker was founder-removed), and the verified member picker
// inline: search and add 2–7 other Verified Badge holders by @handle
// (3–8 total including the founding creator). Shell/validation grammar
// stays PostBountyModal's (fixed overlay, ink-800 panel, derived-boolean
// validation, dirty-close guard, Escape + body scroll lock).
//
// Payouts: each member row carries payoutWallet, resolved SERVER-SIDE
// from the @handle's Privy embedded wallet (User.embeddedWalletAddress)
// when the real POST /api/syndicates lands — the client never invents a
// wallet, so it is null throughout the demo layer. Until then the
// created syndicate persists to localStorage (lib/syndicates/store.ts)
// and enters the board through onCreated.

import { useEffect, useMemo, useState } from "react";
import { Check, Crown, Search, Swords, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEMO_MODE } from "@/lib/demoMode";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { ImageDropzone } from "@/components/bagwork/ImageDropzone";
import { demoExtrasFor } from "@/lib/communities/demo";
import {
  isSyndicateEligible,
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

export function CreateSyndicateModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (s: SyndicateVM) => void;
}) {
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<VerifiedUserVM[]>([]);
  const [confirmClose, setConfirmClose] = useState(false);

  const isDirty =
    name.trim() !== "" ||
    tagline.trim() !== "" ||
    imageUrl !== null ||
    selected.length > 0;

  // Body scroll lock + Escape (PostBountyModal recipe). Escape backs out
  // of the confirm sheet first.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const attemptClose = () => {
    if (isDirty) setConfirmClose(true);
    else onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (confirmClose) setConfirmClose(false);
      else if (isDirty) setConfirmClose(true);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmClose, isDirty, onClose]);

  const nameOk = name.trim().length >= 3;
  const taglineOk = tagline.trim().length >= 3;
  const crewOk = selected.length >= MIN_OTHERS && selected.length <= MAX_OTHERS;
  const valid = nameOk && taglineOk && crewOk;

  const hint = !nameOk
    ? "Name needs at least 3 characters."
    : !taglineOk
      ? "Tagline needs at least 3 characters."
      : !crewOk
        ? `Add at least ${MIN_OTHERS} Verified members.`
        : null;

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
    // Belt-and-braces on top of the pre-filtered pool: nobody below the
    // Verified Matrix tier can enter the selection, whatever path the
    // click took.
    if (!isSyndicateEligible(u.badges)) return;
    setSelected((prev) => {
      const has = prev.some((s) => s.handle === u.handle);
      if (has) return prev.filter((s) => s.handle !== u.handle);
      if (prev.length >= MAX_OTHERS) return prev;
      return [...prev, u];
    });
  };

  const create = () => {
    const artSeed = (name.trim() || "SYNDICATE").toUpperCase();
    // Seeded fallback art for crews without an uploaded graphic — same
    // deterministic derivation the communities cards use.
    const extras = demoExtrasFor(artSeed);
    const id = `syn-local-${artSeed.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
    const vm: SyndicateVM = {
      id,
      name: name.trim(),
      tagline: tagline.trim(),
      imageUrl,
      artSeed,
      motif: extras.motif,
      hue: extras.hue,
      // A brand-new syndicate has no PnL history — it starts honest at $0
      // and earns its rank; the board wears a NEW chip instead of a fake
      // number.
      pnl7dUsd: 0,
      pnl7dPct: 0,
      // payoutWallet stays null client-side — the real create API resolves
      // each @handle's Privy embedded wallet server-side for payouts.
      // The eligibility re-filter is the last line of client enforcement
      // (the real API re-checks the same rule server-side): nothing below
      // the Verified Matrix tier can reach a saved roster.
      members: [
        {
          handle: "you",
          displayName: "You",
          avatarUrl: null,
          founder: true,
          payoutWallet: null,
        },
        ...selected
          .filter((u) => isSyndicateEligible(u.badges))
          .map((u) => ({
            handle: u.handle,
            displayName: u.displayName,
            avatarUrl: u.avatarUrl,
            payoutWallet: null,
          })),
      ],
      ageDays: 0,
      isLocal: true,
    };
    saveLocalSyndicate(vm);
    onCreated(vm);
    onClose();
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
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-ink-700 px-5 py-4">
          <h3 className="text-base font-bold uppercase tracking-wide text-white">
            Create Syndicate
          </h3>
          <button
            type="button"
            onClick={attemptClose}
            aria-label="Close"
            className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-ink-700 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body — everything on one screen */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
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
              onChange={(e) => setTagline(e.target.value.slice(0, TAGLINE_MAX))}
              placeholder="One line of intent — what does this crew do?"
              className={FIELD}
            />
          </div>

          {/* Graphic — the crew's own upload (optional; a seeded mark
              stands in until one is added). */}
          <div>
            <span className={LABEL}>
              Graphic
              <span className="ml-auto font-semibold normal-case tracking-normal text-ink-500">
                optional
              </span>
            </span>
            <ImageDropzone
              value={imageUrl}
              onChange={setImageUrl}
              endpoint="/api/upload/syndicate-graphic"
              label="Upload your crew's graphic"
            />
          </div>

          {/* Members */}
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-xl border border-ink-700 bg-ink-900/60 px-3.5 py-2.5">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-white">
                <Users size={14} className="text-green-400" />
                {memberTotal}/{SYNDICATE_MAX_MEMBERS} members
              </span>
              <span className="text-[10.5px] font-semibold text-ink-500">
                you + {MIN_OTHERS}–{MAX_OTHERS} Verified Matrix members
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
                placeholder="Search Verified Matrix members by @handle…"
                aria-label="Search Verified Matrix members"
                className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none"
              />
            </div>

            {/* Verified pool — capped scroll region so the single screen
                stays compact. */}
            <div className="max-h-[240px] space-y-0.5 overflow-y-auto pr-1">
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
                        {/* max 2: the gold check AND the Matrix subscriber
                            glyph — the paid-verified tier the rule names. */}
                        <BadgeRow badges={u.badges} size={13} max={2} />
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
                    : `No eligible member matches “${q.trim()}” — Syndicates are Verified Matrix (or higher) only.`}
                </p>
              )}
            </div>

            <p className="text-[11px] leading-snug text-ink-500">
              Every member must hold the{" "}
              <span className="font-bold text-ink-300">
                Verified Matrix Badge
              </span>{" "}
              or higher — an active paid subscription with the verified
              check. Non-verified accounts can&apos;t be searched or added.
              Payouts go straight to each member — their @handle&apos;s
              linked Privy wallet is the payout destination.
            </p>
          </div>
        </div>

        {/* Footer — one action, no steps */}
        <div className="flex items-center justify-between gap-3 border-t border-ink-700 px-5 py-4">
          {hint ? <p className="text-[11px] text-ink-500">{hint}</p> : <span />}
          <button
            type="button"
            onClick={create}
            disabled={!valid}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
          >
            <Swords size={15} />
            Create Syndicate
          </button>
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
                  Your name, tagline, graphic and crew picks will be lost.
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

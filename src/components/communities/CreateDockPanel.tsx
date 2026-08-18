"use client";

// CreateDockPanel — the "+ Create" flow lives INSIDE the docking station
// (founder 2026-08-18, superseding the standalone CreateSyndicateModal):
// a type chooser — Create Frat (a regular group chat, no token, no badge
// gate) vs Create Syndicate (the competitive 3–8 crew) — then the chosen
// ONE-SCREEN form, same grammar as the retired modal (no wizards).
//
// The panel renders in the dock on wide screens; CommunitiesView hosts
// the SAME component in a centered sheet below 1440px / without a dock
// provider, so the flow is identical everywhere.
//
// Payout + eligibility contracts are unchanged from the modal: syndicate
// members must pass isSyndicateEligible client-side AND server-side when
// the real POST /api/syndicates lands; payoutWallet stays null in the
// demo layer (Privy embedded wallets resolve server-side by @handle).

import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  Crown,
  MessageCircle,
  Search,
  Swords,
  Users,
  X,
} from "lucide-react";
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
import {
  FRAT_MAX_MEMBERS,
  FRAT_POOL,
  type FratPickVM,
  type FratVM,
} from "@/lib/frats/demo";
import { saveLocalFrat } from "@/lib/frats/store";

const FIELD =
  "h-11 w-full rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-sm text-white placeholder:text-ink-500 transition-colors focus:border-green-400/50 focus:outline-none";
const LABEL =
  "mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-400";

const NAME_MAX = 32;
const TAGLINE_MAX = 60;

type Step = "choose" | "frat" | "syndicate";

export function CreateDockPanel({
  onClose,
  onFratCreated,
  onSyndicateCreated,
}: {
  onClose: () => void;
  onFratCreated: (s: FratVM) => void;
  onSyndicateCreated: (s: SyndicateVM) => void;
}) {
  const [step, setStep] = useState<Step>("choose");
  const title =
    step === "choose"
      ? "Create"
      : step === "frat"
        ? "Create Frat"
        : "Create Syndicate";
  return (
    // The dock panel shell grammar (RoomLeaderboardPanel): bordered
    // charcoal section, header row, independently scrolling body.
    <section
      aria-label={title}
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-900/85 backdrop-blur-md"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-ink-800 px-3.5 py-3">
        {step !== "choose" && (
          <button
            type="button"
            onClick={() => setStep("choose")}
            aria-label="Back to type choice"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft size={15} />
          </button>
        )}
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-bold uppercase tracking-wide text-white">
          {title}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close create panel"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white"
        >
          <X size={15} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3.5">
        {step === "choose" && (
          <div className="space-y-2.5">
            <p className="px-0.5 text-[12px] leading-snug text-ink-400">
              What are you starting?
            </p>
            <button
              type="button"
              onClick={() => setStep("frat")}
              className="flex w-full items-start gap-3 rounded-xl border border-ink-700/70 bg-white/[0.02] p-3.5 text-left transition hover:border-green-400/40 hover:bg-white/[0.05]"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-green-500/12 text-green-300 ring-1 ring-inset ring-green-400/25">
                <MessageCircle size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-bold text-white">
                  Create Frat
                </span>
                <span className="mt-0.5 block text-[12px] leading-snug text-ink-400">
                  A regular group chat for your circle — no token required.
                  Link one later and graduate into a Syndicate.
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setStep("syndicate")}
              className="flex w-full items-start gap-3 rounded-xl border border-ink-700/70 bg-white/[0.02] p-3.5 text-left transition hover:border-green-400/40 hover:bg-white/[0.05]"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-green-500/12 text-green-300 ring-1 ring-inset ring-green-400/25">
                <Swords size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-bold text-white">
                  Create Syndicate
                </span>
                <span className="mt-0.5 block text-[12px] leading-snug text-ink-400">
                  A competitive trading frat — 3–8 members, Verified Matrix
                  Badge or higher, ranked on the board.
                </span>
              </span>
            </button>
          </div>
        )}
        {step === "frat" && <FratCreateForm onCreated={onFratCreated} />}
        {step === "syndicate" && (
          <SyndicateCreateForm onCreated={onSyndicateCreated} />
        )}
      </div>
    </section>
  );
}

/* ── Shared member-picker list row ──────────────────────────────────────
 * One row grammar for both forms; syndicate rows carry badges. */
function PickRow({
  handle,
  displayName,
  avatarUrl,
  badges,
  selected,
  blocked,
  onToggle,
}: {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  badges?: VerifiedUserVM["badges"];
  selected: boolean;
  blocked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={blocked}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.05] disabled:opacity-60",
        selected && "bg-green-500/[0.06]"
      )}
    >
      <Avatar src={avatarUrl} alt={displayName} size={38} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center truncate text-[13.5px] font-bold text-white">
          {displayName}
          {badges && <BadgeRow badges={badges} size={13} max={2} />}
        </span>
        <span className="block truncate text-[12px] text-ink-400">
          @{handle}
        </span>
      </span>
      <span
        className={cn(
          "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition",
          selected ? "border-green-400 bg-green-400 text-black" : "border-ink-600"
        )}
      >
        {selected && <Check size={13} strokeWidth={3} />}
      </span>
    </button>
  );
}

/* ── Frat form — name/tagline/graphic + open member picker ─────────── */
export function FratCreateForm({
  onCreated,
}: {
  onCreated: (s: FratVM) => void;
}) {
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<FratPickVM[]>([]);

  // You + at least one other person makes it a group chat.
  const MAX_OTHERS = FRAT_MAX_MEMBERS - 1;
  const nameOk = name.trim().length >= 3;
  const crewOk = selected.length >= 1 && selected.length <= MAX_OTHERS;
  const valid = nameOk && crewOk;
  const hint = !nameOk
    ? "Name needs at least 3 characters."
    : !crewOk
      ? "Add at least 1 member."
      : null;

  // Demo-layer honesty: the canonical cast only surfaces under demo/dev;
  // flag-off create shows an honestly-empty picker until a real
  // user-search API exists.
  const offerPool =
    DEMO_MODE || process.env.NODE_ENV === "development" ? FRAT_POOL : [];
  const norm = q.trim().toLowerCase();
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
  const isSelected = (u: FratPickVM) =>
    selected.some((s) => s.handle === u.handle);
  const atCap = selected.length >= MAX_OTHERS;
  const toggle = (u: FratPickVM) => {
    setSelected((prev) => {
      const has = prev.some((s) => s.handle === u.handle);
      if (has) return prev.filter((s) => s.handle !== u.handle);
      if (prev.length >= MAX_OTHERS) return prev;
      return [...prev, u];
    });
  };

  const create = () => {
    const artSeed = (name.trim() || "FRAT").toUpperCase();
    const extras = demoExtrasFor(artSeed);
    const id = `sq-local-${artSeed.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
    const vm: FratVM = {
      id,
      name: name.trim(),
      tagline: tagline.trim(),
      imageUrl,
      artSeed,
      motif: extras.motif,
      hue: extras.hue,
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
      linkedMint: null,
    };
    saveLocalFrat(vm);
    onCreated(vm);
  };

  return (
    <div className="space-y-4">
      <div>
        <label className={LABEL} htmlFor="sqd-name">
          Frat name
          <span className="ml-auto font-semibold normal-case tracking-normal text-ink-500">
            {name.length}/{NAME_MAX}
          </span>
        </label>
        <input
          id="sqd-name"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, NAME_MAX))}
          placeholder="e.g. Night Shift"
          className={FIELD}
          // eslint-disable-next-line jsx-a11y/no-autofocus -- choosing a
          // create type IS the request to type (modal precedent).
          autoFocus
        />
      </div>
      <div>
        <label className={LABEL} htmlFor="sqd-tagline">
          Tagline
          <span className="ml-auto font-semibold normal-case tracking-normal text-ink-500">
            optional · {tagline.length}/{TAGLINE_MAX}
          </span>
        </label>
        <input
          id="sqd-tagline"
          value={tagline}
          onChange={(e) => setTagline(e.target.value.slice(0, TAGLINE_MAX))}
          placeholder="One line — what's this chat for?"
          className={FIELD}
        />
      </div>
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
          label="Upload your frat's graphic"
        />
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-ink-700 bg-ink-900/60 px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-white">
            <Users size={14} className="text-green-400" />
            {selected.length + 1}/{FRAT_MAX_MEMBERS} members
          </span>
          <span className="text-[10.5px] font-semibold text-ink-500">
            anyone can join a frat
          </span>
        </div>
        <div className="flex items-center gap-3 rounded-xl bg-green-500/[0.06] px-2.5 py-2">
          <Avatar src={null} alt="You" size={38} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 truncate text-[13.5px] font-bold text-white">
              You
              <Crown size={13} className="text-yellow-400" />
            </span>
            <span className="block truncate text-[12px] text-ink-400">
              Frat founder
            </span>
          </span>
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-green-400 bg-green-400 text-black">
            <Check size={13} strokeWidth={3} />
          </span>
        </div>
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
        <div className="flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-3.5 transition-colors focus-within:border-green-400/45">
          <Search size={15} className="shrink-0 text-ink-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search members by @handle…"
            aria-label="Search members"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none"
          />
        </div>
        <div className="max-h-[220px] space-y-0.5 overflow-y-auto pr-1">
          {pool.map((u) => (
            <PickRow
              key={u.handle}
              handle={u.handle}
              displayName={u.displayName}
              avatarUrl={u.avatarUrl}
              selected={isSelected(u)}
              blocked={!isSelected(u) && atCap}
              onToggle={() => toggle(u)}
            />
          ))}
          {pool.length === 0 && (
            <p className="px-2.5 py-6 text-center text-[12.5px] text-ink-500">
              {offerPool.length === 0
                ? "Member search is coming online — no one to add yet."
                : `No member matches “${q.trim()}”.`}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-ink-800 pt-3.5">
        {hint ? <p className="text-[11px] text-ink-500">{hint}</p> : <span />}
        <button
          type="button"
          onClick={create}
          disabled={!valid}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
        >
          <MessageCircle size={15} />
          Create Frat
        </button>
      </div>
    </div>
  );
}

/* ── Syndicate form — the retired modal's one screen, dock-shaped ─────
 * Rules unchanged: 3–8 total members, every pick through
 * isSyndicateEligible (Verified Matrix Badge or higher), payouts to each
 * @handle's Privy wallet resolved server-side by the real API. */
export function SyndicateCreateForm({
  onCreated,
}: {
  onCreated: (s: SyndicateVM) => void;
}) {
  const MAX_OTHERS = SYNDICATE_MAX_MEMBERS - 1;
  const MIN_OTHERS = SYNDICATE_MIN_MEMBERS - 1;
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<VerifiedUserVM[]>([]);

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

  const offerPool =
    DEMO_MODE || process.env.NODE_ENV === "development" ? VERIFIED_POOL : [];
  const norm = q.trim().toLowerCase();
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
    // Belt-and-braces on top of the pre-filtered pool (the real API
    // re-checks the same rule server-side).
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
      // A brand-new syndicate starts honest at $0 and earns its rank.
      pnl7dUsd: 0,
      pnl7dPct: 0,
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
  };

  return (
    <div className="space-y-4">
      <div>
        <label className={LABEL} htmlFor="syn-dock-name">
          Syndicate name
          <span className="ml-auto font-semibold normal-case tracking-normal text-ink-500">
            {name.length}/{NAME_MAX}
          </span>
        </label>
        <input
          id="syn-dock-name"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, NAME_MAX))}
          placeholder="e.g. Midas Protocol"
          className={FIELD}
          // eslint-disable-next-line jsx-a11y/no-autofocus -- choosing a
          // create type IS the request to type (modal precedent).
          autoFocus
        />
      </div>
      <div>
        <label className={LABEL} htmlFor="syn-dock-tagline">
          Tagline
          <span className="ml-auto font-semibold normal-case tracking-normal text-ink-500">
            {tagline.length}/{TAGLINE_MAX}
          </span>
        </label>
        <input
          id="syn-dock-tagline"
          value={tagline}
          onChange={(e) => setTagline(e.target.value.slice(0, TAGLINE_MAX))}
          placeholder="One line of intent — what does this crew do?"
          className={FIELD}
        />
      </div>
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

      <div className="space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-ink-700 bg-ink-900/60 px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-white">
            <Users size={14} className="text-green-400" />
            {selected.length + 1}/{SYNDICATE_MAX_MEMBERS} members
          </span>
          <span className="text-[10.5px] font-semibold text-ink-500">
            you + {MIN_OTHERS}–{MAX_OTHERS} Verified Matrix members
          </span>
        </div>
        <div className="flex items-center gap-3 rounded-xl bg-green-500/[0.06] px-2.5 py-2">
          <Avatar src={null} alt="You" size={38} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 truncate text-[13.5px] font-bold text-white">
              You
              <Crown size={13} className="text-yellow-400" />
            </span>
            <span className="block truncate text-[12px] text-ink-400">
              Syndicate founder
            </span>
          </span>
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-green-400 bg-green-400 text-black">
            <Check size={13} strokeWidth={3} />
          </span>
        </div>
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
        <div className="max-h-[220px] space-y-0.5 overflow-y-auto pr-1">
          {pool.map((u) => (
            <PickRow
              key={u.handle}
              handle={u.handle}
              displayName={u.displayName}
              avatarUrl={u.avatarUrl}
              badges={u.badges}
              selected={isSelected(u)}
              blocked={!isSelected(u) && atCap}
              onToggle={() => toggle(u)}
            />
          ))}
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
          <span className="font-bold text-ink-300">Verified Matrix Badge</span>{" "}
          or higher — an active paid subscription with the verified check.
          Payouts go straight to each member — their @handle&apos;s linked
          Privy wallet is the payout destination.
        </p>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-ink-800 pt-3.5">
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
    </div>
  );
}

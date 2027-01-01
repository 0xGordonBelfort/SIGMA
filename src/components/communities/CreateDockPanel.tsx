"use client";

// CreateDockPanel — the "+ Create" flow INSIDE the docking station.
// Founder 2026-08-18 (unification): Frats are THE category, so the old
// two-type chooser (Squad | Syndicate) is gone — one Create Frat screen
// whose member picker is a TEAM REGISTRATION step: badges are shown on
// every candidate and a live counter tracks the payout rule (every frat
// boards and accumulates P&L; payouts unlock at 3 Verified Matrix
// members — isSyndicateEligible, the same predicate the Syndicates era
// enforced, re-checked server-side when the real POST /api/frats lands).
//
// The panel renders in the dock on wide screens; CommunitiesView hosts
// the SAME component in a centered sheet below 1200px / without a dock
// provider, so the flow is identical everywhere.

import { useMemo, useState } from "react";
import {
  BadgeCheck,
  Check,
  Crown,
  MessageCircle,
  Search,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { DEMO_MODE } from "@/lib/demoMode";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { usePeopleSearch } from "@/components/messages/usePeoplePicker";
import { ImageDropzone } from "@/components/bagwork/ImageDropzone";
import { demoExtrasFor } from "@/lib/communities/demo";
import { isSyndicateEligible } from "@/lib/syndicates/demo";
import {
  FRAT_MAX_MEMBERS,
  FRAT_MIN_MEMBERS,
  FRAT_POOL,
  PAYOUT_MIN_VERIFIED,
  isVerifiedHandleShown,
  type FratPickVM,
  type FratVM,
} from "@/lib/frats/demo";
import { fratFromServer, saveLocalFrat } from "@/lib/frats/store";
import type { SerializedFrat } from "@/lib/frats/serialize";

const FIELD =
  "h-11 w-full rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-sm text-white placeholder:text-ink-500 transition-colors focus:border-green-400/50 focus:outline-none";
const LABEL =
  "mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-ink-400";

const NAME_MAX = 32;
const TAGLINE_MAX = 60;

export function CreateDockPanel({
  onClose,
  onFratCreated,
}: {
  onClose: () => void;
  onFratCreated: (s: FratVM) => void;
}) {
  return (
    // The dock panel shell grammar (RoomLeaderboardPanel): bordered
    // charcoal section, header row, independently scrolling body.
    <section
      aria-label="Create Frat"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-900/85 backdrop-blur-md"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-ink-800 px-3.5 py-3">
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-bold uppercase tracking-wide text-white">
          Create Frat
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
        <FratCreateForm onCreated={onFratCreated} />
      </div>
    </section>
  );
}

export function FratCreateForm({
  onCreated,
}: {
  onCreated: (s: FratVM) => void;
}) {
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [subscriberGated, setSubscriberGated] = useState(false);
  const [payoutsEnabled, setPayoutsEnabled] = useState(false);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<FratPickVM[]>([]);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const demo = useDemoMode();

  // The payout meter: registered Verified members (you count when the
  // viewer's own badge is knowable — the viewer's demo switch, or plain
  // dev). Display only: the server re-derives the payout rule itself.
  const verifiedRegistered =
    selected.filter((u) => isSyndicateEligible(u.badges)).length +
    (isVerifiedHandleShown("you", demo) ? 1 : 0);
  const payoutsUnlocked = verifiedRegistered >= PAYOUT_MIN_VERIFIED;

  const MAX_OTHERS = FRAT_MAX_MEMBERS - 1;
  const MIN_OTHERS = FRAT_MIN_MEMBERS - 1;
  const nameOk = name.trim().length >= 3;
  const crewOk = selected.length >= MIN_OTHERS && selected.length <= MAX_OTHERS;
  // Payouts ON turns the informational meter into a HARD gate — the
  // server re-derives the same rule and would 422 anyway; blocking here
  // keeps the meter honest instead of round-tripping to fail.
  const payoutsBlocked = payoutsEnabled && !payoutsUnlocked;
  const valid = nameOk && crewOk && !payoutsBlocked;
  const hint = !nameOk
    ? "Name needs at least 3 characters."
    : !crewOk
      ? `Register at least ${MIN_OTHERS} team members.`
      : payoutsBlocked
        ? `Payouts need ${PAYOUT_MIN_VERIFIED} Verified members registered.`
        : null;

  // Real people come from the shared user search (/api/users/search, the
  // New Message picker's source — badges included, so the Verified counter
  // reads real attestation). The canonical demo cast is ADDED on top only
  // for a viewer whose demo switch is on (or plain `next dev` without the
  // beta flag). Before, switch-off create offered nobody at all, so Create
  // could never enable and no real frat could be made.
  const demoCast =
    demo || (!DEMO_MODE && process.env.NODE_ENV === "development");
  const { results: searchResults, searching } = usePeopleSearch(q);
  const offerPool = useMemo(() => {
    const demoPool = demoCast ? FRAT_POOL : [];
    const real: FratPickVM[] = searchResults.map((u) => ({
      handle: u.username,
      displayName: u.displayName ?? u.username,
      avatarUrl: u.avatarUrl,
      badges: (u as { badges?: UserBadge[] }).badges ?? [],
    }));
    const demoHandles = new Set(demoPool.map((u) => u.handle));
    return [...demoPool, ...real.filter((u) => !demoHandles.has(u.handle))];
  }, [demoCast, searchResults]);
  // '@alice' is how the placeholder invites a search; handles are stored
  // without the sigil (the server search strips it too), so strip it here
  // or every real result is filtered out locally.
  const norm = q.trim().toLowerCase().replace(/^[@$]+/, "");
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

  // Pure-local create — the pre-API path, kept VERBATIM as the 401
  // fallback so the signed-out /preview benches still complete the flow.
  const createLocal = () => {
    const artSeed = (name.trim() || "FRAT").toUpperCase();
    const extras = demoExtrasFor(artSeed);
    const id = `sq-local-${artSeed.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
    const vm: FratVM = {
      id,
      name: name.trim(),
      tagline: tagline.trim(),
      imageUrl,
      bannerUrl,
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
      ...(subscriberGated ? { subscriberGated: true } : {}),
      ...(payoutsEnabled ? { payoutsEnabled: true } : {}),
      // A brand-new frat starts honest at $0 and earns its board rank.
      pnl7dUsd: 0,
      pnl7dPct: 0,
    };
    saveLocalFrat(vm);
    onCreated(vm);
  };

  // Server-first create (founder vision 2026-08-27): POST /api/frats is
  // the source of truth; the localStorage row becomes an offline MIRROR of
  // the server frat (isLocal deliberately absent — /sq/[id] re-resolves it
  // from the server). 401 falls back to the pure-local path above.
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/frats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          tagline: tagline.trim() || undefined,
          imageUrl: imageUrl ?? undefined,
          bannerUrl: bannerUrl ?? undefined,
          subscriberGated,
          payoutsEnabled,
          members: selected.map((u) => u.handle),
        }),
      });
      if (res.status === 401) {
        createLocal();
        return;
      }
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        frat?: SerializedFrat;
      } | null;
      if (res.ok && data?.ok && data.frat) {
        const vm = fratFromServer(data.frat);
        // Keep the fresh art + $0 board seed the local path establishes.
        const mirror: FratVM = { ...vm, pnl7dUsd: 0, pnl7dPct: 0 };
        saveLocalFrat(mirror);
        onCreated(mirror);
        return;
      }
      // Honest inline failure — never a fake success.
      setSubmitError(
        data?.error === "PAYOUTS_NEEDS_3_VERIFIED"
          ? `Payouts need ${PAYOUT_MIN_VERIFIED} Verified members registered.`
          : data?.error === "NEED_TWO_MEMBERS"
          ? `Register at least ${MIN_OTHERS} team members.`
          : // The route now 403s this when "Subscribers only" is on but the
            // founder has no subscription product. Without its own branch the
            // generic "try again" would send them round a loop that can never
            // succeed, since retrying changes nothing.
            data?.error === "CREATOR_SUBS_NOT_ENABLED"
            ? "Turn on creator subscriptions in Settings before making this frat subscribers-only."
            : "Couldn't create the frat — try again."
      );
    } catch {
      setSubmitError("Couldn't create the frat — check your connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <label className={LABEL} htmlFor="frat-name">
          Frat name
          <span className="ml-auto font-semibold normal-case tracking-normal text-ink-500">
            {name.length}/{NAME_MAX}
          </span>
        </label>
        <input
          id="frat-name"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, NAME_MAX))}
          placeholder="e.g. Night Shift"
          className={FIELD}
          // eslint-disable-next-line jsx-a11y/no-autofocus -- opening the
          // create panel IS the request to type (modal precedent).
          autoFocus
        />
      </div>
      <div>
        <label className={LABEL} htmlFor="frat-tagline">
          Tagline
          <span className="ml-auto font-semibold normal-case tracking-normal text-ink-500">
            optional · {tagline.length}/{TAGLINE_MAX}
          </span>
        </label>
        <input
          id="frat-tagline"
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
          label="Upload your frat's graphic"
        />
      </div>
      <div>
        <span className={LABEL}>
          Banner
          <span className="ml-auto font-semibold normal-case tracking-normal text-ink-500">
            optional · wide, 3:1 recommended
          </span>
        </span>
        <ImageDropzone
          value={bannerUrl}
          onChange={setBannerUrl}
          endpoint="/api/upload/syndicate-graphic"
          label="Upload a wide banner"
        />
      </div>

      {/* ── Team registration — the founder registers members here; the
            verified counter tracks the payout rule live. ── */}
      <div className="space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-ink-700 bg-ink-900/60 px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-white">
            <Users size={14} className="text-green-400" />
            {selected.length + 1}/{FRAT_MAX_MEMBERS} registered
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-[10.5px] font-bold",
              payoutsUnlocked ? "text-green-300" : "text-ink-500"
            )}
          >
            <BadgeCheck size={13} />
            {verifiedRegistered}/{PAYOUT_MIN_VERIFIED} Verified ·{" "}
            {payoutsUnlocked ? "payouts unlocked" : "payouts locked"}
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
            placeholder="Register team members by @handle…"
            aria-label="Register team members"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none"
          />
        </div>
        <div className="max-h-[220px] space-y-0.5 overflow-y-auto pr-1">
          {pool.map((u) => {
            const sel = isSelected(u);
            return (
              <button
                key={u.handle}
                type="button"
                onClick={() => toggle(u)}
                disabled={!sel && atCap}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.05] disabled:opacity-60",
                  sel && "bg-green-500/[0.06]"
                )}
              >
                <Avatar src={u.avatarUrl} alt={u.displayName} size={38} />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center truncate text-[13.5px] font-bold text-white">
                    {u.displayName}
                    <BadgeRow badges={u.badges} size={13} max={2} />
                  </span>
                  <span className="block truncate text-[12px] text-ink-400">
                    @{u.handle}
                  </span>
                </span>
                {isSyndicateEligible(u.badges) && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-green-500/10 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-green-300 ring-1 ring-inset ring-green-400/25">
                    Verified
                  </span>
                )}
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
              {!norm
                ? "Search for teammates by @handle or name."
                : searching
                  ? "Searching…"
                  : `No member matches “${q.trim()}”.`}
            </p>
          )}
        </div>
        <p className="text-[11px] leading-snug text-ink-500">
          Every frat boards and accumulates P&amp;L. To be eligible for{" "}
          <span className="font-bold text-ink-300">payouts</span>, register at
          least {PAYOUT_MIN_VERIFIED} members holding the{" "}
          <span className="font-bold text-ink-300">Verified Matrix Badge</span>{" "}
          or higher. You can add or manage registered members later from the
          frat&apos;s chat.
        </p>
      </div>

      {/* ── Access + payouts (founder vision 2026-08-27) ── */}
      <div className="space-y-2.5">
        <ToggleRow
          label="Subscribers only"
          sub="Members must subscribe to you to join the chat."
          checked={subscriberGated}
          onChange={setSubscriberGated}
        />
        <ToggleRow
          label="Enable P&L + payouts"
          sub={`Boards with payouts on — needs ${PAYOUT_MIN_VERIFIED}+ Verified registered members.`}
          checked={payoutsEnabled}
          onChange={setPayoutsEnabled}
        >
          {payoutsBlocked && (
            <p className="mt-2 border-t border-ink-700/70 pt-2 text-[11px] font-semibold leading-snug text-ink-400">
              <span className="text-rose-300">
                {verifiedRegistered}/{PAYOUT_MIN_VERIFIED} Verified registered
              </span>{" "}
              — register {PAYOUT_MIN_VERIFIED - verifiedRegistered} more
              Verified {PAYOUT_MIN_VERIFIED - verifiedRegistered === 1 ? "member" : "members"}{" "}
              to create with payouts on.
            </p>
          )}
        </ToggleRow>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-ink-800 pt-3.5">
        {submitError ? (
          <p className="text-[11px] font-semibold text-rose-300">
            {submitError}
          </p>
        ) : hint ? (
          <p className="text-[11px] text-ink-500">{hint}</p>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => void create()}
          disabled={!valid || busy}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50"
        >
          <MessageCircle size={15} />
          {busy ? "Creating…" : "Create Frat"}
        </button>
      </div>
    </div>
  );
}

/** Field-grammar toggle row — the ads-field switch recipe on the form's
 *  recessed surface; `children` hosts an inline hint under the hairline. */
function ToggleRow({
  label,
  sub,
  checked,
  onChange,
  children,
}: {
  label: string;
  sub: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-900/60 px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-white">{label}</div>
          <div className="text-[11px] leading-snug text-ink-400">{sub}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={label}
          onClick={() => onChange(!checked)}
          className={cn(
            "relative h-6 w-11 shrink-0 rounded-full transition",
            checked ? "bg-green-500" : "bg-ink-700"
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all",
              checked ? "left-[22px]" : "left-0.5"
            )}
          />
        </button>
      </div>
      {children}
    </div>
  );
}

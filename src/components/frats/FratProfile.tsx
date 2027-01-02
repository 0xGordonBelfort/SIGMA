"use client";

// FratProfile — the Frat Profile page body (/sq/[id]/profile, founder
// vision 2026-08-27: every frat gets a profile page with graphic AND
// banner). Rendered two ways by the page shell:
//   • DB-backed frats arrive pre-serialized (SerializedFrat) from the
//     server component;
//   • demo-cohort / local-only ids (no DB row) resolve in
//     FratProfileFallback below — the FratRoom's exact client resolution
//     (localStorage stores + demo cohort + adapted ex-syndicates), the
//     cohort only with the viewer's demo switch on, honest notFound()
//     otherwise.
//
// Grammar mirrors the user profile header (banner plate → square graphic
// straddling the edge → identity/roster) with the frat surfaces' own
// vocabulary: procedural CommunityArt when no graphic was uploaded,
// MembersPanel's roster-row + Verified-pill treatment, and its exact
// "X/3 Verified members" payout framing. USD payout figures render only
// when real — none exist yet, so the payouts panel shows the honest
// pending state, never invented totals.

import { useEffect, useState } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  BadgeCheck,
  Coins,
  Crown,
  Lock,
  MessageCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { ArtImg } from "@/components/ui/ArtImg";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { useLinkedToken } from "@/components/frats/useLinkedToken";
import { demoExtrasFor } from "@/lib/communities/demo";
import { DEMO_MODE } from "@/lib/demoMode";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  DEMO_MARKET_ROWS,
  demoMintForTicker,
} from "@/lib/launchpad/demoLaunches";
import { formatUsdCompact } from "@/lib/communities/format";
import type { SerializedFrat } from "@/lib/frats/serialize";
import {
  PAYOUT_MIN_VERIFIED,
  demoFrats,
  fratFromSyndicate,
  isVerifiedHandleShown,
  verifiedMemberCount,
  type FratVM,
} from "@/lib/frats/demo";
import { demoSyndicates } from "@/lib/syndicates/demo";
import { loadLocalSyndicates } from "@/lib/syndicates/store";
import {
  loadFratLink,
  loadFratMembers,
  loadLocalFrats,
} from "@/lib/frats/store";

// Resolution through the demo table follows the viewer's demo switch (plus
// plain `next dev` without the beta flag — FratRoom's rule): a link written
// while the switch was on degrades to the honest short-mint rendering once
// it is off — never invented metadata.
const ROW_BY_MINT = new Map(
  DEMO_MARKET_ROWS.map((r) => [demoMintForTicker(r.ticker), r])
);
function demoRowFor(mint: string | null, demo: boolean) {
  if (!mint) return undefined;
  if (!(demo || (!DEMO_MODE && process.env.NODE_ENV === "development"))) {
    return undefined;
  }
  return ROW_BY_MINT.get(mint);
}

/** Optional procedural-art override — the demo fallback passes the VM's
 *  own seeded recipe so the profile paints the SAME canvas as the board
 *  tile; DB-backed frats derive from the name (the cohort's own seeding
 *  convention: demoExtrasFor(name.toUpperCase())). */
export interface FratArtSpec {
  seed: string;
  motif: string;
  hue: number;
}

export function FratProfile({
  frat,
  art,
  serverBacked = false,
}: {
  frat: SerializedFrat;
  art?: FratArtSpec;
  /** The frat came from the DB. Its payouts gate (≥3 Matrix-verified
   *  teammates) was re-derived from REAL badges server-side at create and
   *  on every roster PATCH — the demo-cast isVerifiedHandle predicate
   *  cannot see those badges, so re-deriving here would falsely print
   *  0/3 on a frat the server already verified. */
  serverBacked?: boolean;
}) {
  const demo = useDemoMode();
  const fallbackArt = demoExtrasFor(frat.name.toUpperCase());
  const seed = art?.seed ?? frat.name.toUpperCase();
  const motif = art?.motif ?? fallbackArt.motif;
  const hue = art?.hue ?? fallbackArt.hue;

  const verified = frat.members.filter((m) =>
    isVerifiedHandleShown(m.handle, demo)
  ).length;
  // Server frats with payouts ON passed the badge gate at registration —
  // trust that enforcement instead of the demo-cast predicate.
  const unlocked =
    (serverBacked && frat.payoutsEnabled) || verified >= PAYOUT_MIN_VERIFIED;
  const linkedRow = demoRowFor(frat.linkedMint, demo) ?? null;
  const real = useLinkedToken(linkedRow ? null : frat.linkedMint).token;
  const linked = linkedRow ?? real;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-16">
      <Link
        href={`/sq/${frat.id}`}
        className="mb-4 mt-4 inline-flex items-center gap-1.5 text-sm text-ink-400 transition hover:text-white"
      >
        <ArrowLeft size={16} /> {frat.name} chat
      </Link>

      {/* Banner — uploaded artwork when the frat has one; otherwise a
          gradient from the frat's own procedural-art hue (paint, not data). */}
      <div className="relative w-full overflow-hidden rounded-2xl border border-white/10 bg-ink-800 aspect-[3/1]">
        {frat.bannerUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={frat.bannerUrl}
            alt={`${frat.name} banner`}
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <div
            className="h-full w-full"
            style={{
              background: `linear-gradient(135deg, hsl(${hue},40%,16%), hsl(${hue},28%,6%))`,
            }}
          />
        )}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(to top, rgba(0,0,0,0.45), rgba(0,0,0,0) 45%)",
          }}
        />
      </div>

      {/* Stagger band — square graphic half over the banner edge, the
          Open-chat CTA right-aligned on the same eye-line. */}
      <div className="flex items-end justify-between gap-3">
        <div className="relative -mt-12 ml-2 shrink-0">
          <span className="relative block h-24 w-24 overflow-hidden rounded-2xl bg-ink-900 ring-4 ring-ink-900">
            <CommunityArt
              ticker={seed}
              motif={motif}
              hue={hue}
              imageUrl={frat.imageUrl}
              tag="profile"
            />
          </span>
        </div>
        <div className="pt-3">
          <Link
            href={`/sq/${frat.id}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-semibold text-black transition hover:bg-ink-200"
          >
            <MessageCircle size={14} /> Open chat
          </Link>
        </div>
      </div>

      {/* Identity. */}
      <div className="mt-3 px-1">
        <h1 className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-2xl font-extrabold leading-tight text-white">
          <span className="min-w-0 truncate">{frat.name}</span>
          {frat.subscriberGated && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-ink-300 ring-1 ring-inset ring-white/15">
              <Lock size={10} className="text-yellow-300/80" /> Subscribers
            </span>
          )}
        </h1>
        {frat.tagline && (
          <p className="mt-1 text-sm leading-relaxed text-ink-300">
            {frat.tagline}
          </p>
        )}

        {/* Founder chip + age. */}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-ink-400">
          {frat.creatorHandle && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-700 bg-ink-900/60 px-2.5 py-1 font-semibold text-white">
              <Crown size={12} className="text-yellow-400" />
              @{frat.creatorHandle}
              <span className="font-normal text-ink-500">founder</span>
            </span>
          )}
          <span>
            {frat.members.length} member{frat.members.length === 1 ? "" : "s"}
          </span>
          <span className="text-ink-600">·</span>
          <span>
            {frat.ageDays === 0 ? "created today" : `${frat.ageDays}d old`}
          </span>
        </div>

        {/* Linked-token chip — the graduation-precursor signal. */}
        {frat.linkedMint && (
          <div className="mt-3">
            <Link
              href={`/launchpad?tab=dex&v2=${frat.linkedMint}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-green-400/30 bg-green-500/[0.07] px-2.5 py-1 text-[12px] font-bold text-green-300 transition hover:bg-green-500/[0.14]"
            >
              {real?.imageUrl ? (
                <span className="h-4 w-4 shrink-0 overflow-hidden rounded-[4px]">
                  <ArtImg src={real.imageUrl} className="h-full w-full object-cover" />
                </span>
              ) : (
                <Coins size={12} />
              )}
              {linked
                ? `$${linked.ticker} · ${linked.name}`
                : `${frat.linkedMint.slice(0, 4)}…${frat.linkedMint.slice(-4)}`}
              {linked?.marketCapUsd ? (
                <span className="font-semibold text-green-400/70">
                  {formatUsdCompact(linked.marketCapUsd)} MC
                </span>
              ) : null}
            </Link>
          </div>
        )}
      </div>

      {/* Payouts — only when the frat opted in. The X/3 framing is
          MembersPanel's exact rule; no real distribution figures exist yet,
          so the totals row is an honest pending state. */}
      {frat.payoutsEnabled && (
        <div className="mt-5 rounded-2xl border border-ink-700/70 bg-ink-800 p-3.5">
          <h2 className="mb-2.5 text-[11px] font-bold uppercase tracking-wide text-ink-400">
            Payouts
          </h2>
          <div
            className={cn(
              "flex items-center gap-2 rounded-xl border px-3.5 py-2.5",
              unlocked
                ? "border-green-400/30 bg-green-500/[0.07]"
                : "border-ink-700 bg-ink-900/60"
            )}
          >
            <BadgeCheck
              size={15}
              className={unlocked ? "text-green-400" : "text-ink-500"}
            />
            <span
              className={cn(
                "text-[11.5px] font-bold",
                unlocked ? "text-green-300" : "text-ink-400"
              )}
            >
              {serverBacked && unlocked
                ? `Verified team (${PAYOUT_MIN_VERIFIED}+ at registration) — payouts unlocked`
                : `${verified}/${PAYOUT_MIN_VERIFIED} Verified members — ${unlocked ? "payouts unlocked" : "payouts locked"}`}
            </span>
          </div>
          <p className="mt-2.5 rounded-xl border border-ink-700 bg-ink-900/60 px-3.5 py-3 text-[12px] leading-relaxed text-ink-400">
            No payouts distributed yet — totals appear here once the payout
            pipeline goes live.
          </p>
        </div>
      )}

      {/* Member strip — MembersPanel's roster-row grammar (read-only). */}
      <div className="mt-5 rounded-2xl border border-ink-700/70 bg-ink-800 p-3.5">
        <h2 className="mb-2.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-ink-400">
          Members
          <span className="font-semibold normal-case tracking-normal text-ink-500">
            {frat.members.length}
          </span>
        </h2>
        <div className="space-y-0.5">
          {frat.members.map((m) => (
            <div
              key={m.handle}
              className="flex items-center gap-3 rounded-xl border border-ink-800/70 bg-white/[0.02] px-2.5 py-2"
            >
              <Avatar src={m.avatarUrl} alt={m.displayName} size={36} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5 truncate text-[13.5px] font-bold text-white">
                  {m.displayName}
                  {m.founder && <Crown size={12} className="text-yellow-400" />}
                </span>
                <span className="block truncate text-[12px] text-ink-400">
                  @{m.handle}
                </span>
              </span>
              {isVerifiedHandleShown(m.handle, demo) && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-green-500/10 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-green-300 ring-1 ring-inset ring-green-400/25">
                  Verified
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── Demo / local-only fallback ─────────────────────────────────────────
 * The FratRoom's resolution verbatim: localStorage frats + adapted
 * ex-syndicate stores, then the demo cohorts (which are [] flag-off) —
 * resolved AFTER mount because localStorage is client-only. Missing id →
 * notFound(), the same honest 404 the API returns for these ids. */

/** FratVM → the serialized wire shape, so both render paths share one
 *  profile body. The VM carries bannerUrl and the creator's explicit
 *  payoutsEnabled opt-in (CreateDockPanel sets both); the 3-Verified
 *  derivation is only the fallback for pre-toggle demo-cohort frats. */
function serializeVm(s: FratVM, demo: boolean): SerializedFrat {
  const founder = s.members.find((m) => m.founder);
  return {
    id: s.id,
    name: s.name,
    tagline: s.tagline,
    imageUrl: s.imageUrl ?? null,
    bannerUrl: s.bannerUrl ?? null,
    creatorHandle: founder?.handle ?? "",
    // Demo/local frats have no server rows, so there is no stable id to carry;
    // the id-based ownership checks simply do not match, and these surfaces
    // fall back to the handle comparison they always used.
    creatorId: "",
    subscriberGated: s.subscriberGated === true,
    payoutsEnabled:
      s.payoutsEnabled ??
      verifiedMemberCount(s.members, demo) >= PAYOUT_MIN_VERIFIED,
    linkedMint: s.linkedMint ?? null,
    ageDays: s.ageDays,
    createdAt: new Date(Date.now() - s.ageDays * 86_400_000).toISOString(),
    members: s.members.map((m) => ({
      handle: m.handle,
      displayName: m.displayName,
      avatarUrl: m.avatarUrl ?? null,
      founder: m.founder === true,
      userId: null,
      username: null,
    })),
  };
}

export function FratProfileFallback({ id }: { id: string }) {
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "missing" }
    | { status: "ready"; frat: SerializedFrat; art: FratArtSpec }
  >({ status: "loading" });
  const demo = useDemoMode();

  useEffect(() => {
    const all = [
      ...loadLocalFrats(),
      ...loadLocalSyndicates().map(fratFromSyndicate),
      ...demoFrats(demo),
      ...demoSyndicates(demo).map(fratFromSyndicate),
    ];
    let s = all.find((x) => x.id === id);
    if (!s) {
      setState({ status: "missing" });
      return;
    }
    // The room's overlays: Manage-Members roster edits + token links beat
    // the seeded values, so the profile matches what the chat shows.
    const overlay = loadFratMembers(s.id);
    if (overlay) s = { ...s, members: overlay };
    const linked = loadFratLink(s.id) ?? s.linkedMint ?? null;
    setState({
      status: "ready",
      frat: serializeVm({ ...s, linkedMint: linked }, demo),
      art: { seed: s.artSeed, motif: s.motif, hue: s.hue },
    });
  }, [id, demo]);

  if (state.status === "missing") notFound();
  if (state.status === "loading") return null;
  return <FratProfile frat={state.frat} art={state.art} />;
}

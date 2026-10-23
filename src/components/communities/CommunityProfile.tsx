// CommunityProfile — the Community Profile page body (/c/[mint]/profile,
// founder vision 2026-08-27: every launch gets a profile page "similar to
// a user's For You profile"). Server-renderable: the page resolves the
// launch (real row or DEMO_MODE cohort) and passes plain data; the only
// client islands are CommunityArt's canvas painter and the badge row.
//
// Grammar follows the user profile header exactly: rounded 3:1 banner
// plate with a faint hairline → the square token art straddling the
// banner's bottom edge (ring-4 ring-ink-900) → identity, stats,
// description, socials. This is the FIRST community surface to consume
// TokenLaunch.bannerUrl (respecting bannerMediaType like the DEX
// screener's hover card); null degrades to the token art blurred, then to
// the ticker's procedural hue gradient — paint, never data.

import Link from "next/link";
import { ArrowLeft, CandlestickChart, Twitter, Send, Globe2, ExternalLink, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { formatCompact, formatUsdCompact } from "@/lib/communities/format";
import {
  TokenChatPlus,
  TokenProfileChart,
  TokenProfileTabs,
} from "@/components/communities/TokenProfileTabs";

export interface CommunityProfileData {
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  bannerUrl: string | null;
  /** Renderer hint for bannerUrl: "image" | "gif" | "video" | null(=image). */
  bannerMediaType: string | null;
  /** Launch description, falling back to the tagline upstream. null → hidden. */
  description: string | null;
  /** Creator identity — same resolution rules as /c/[mint] (Sigma owner →
   *  truncated wallet → demo handle → empty ⇒ "Creator unknown"). */
  creator: { handle: string; avatarUrl: string | null; isReal: boolean };
  badges: UserBadge[];
  /** USD-first stats — null renders "—", never a hardcoded figure. */
  marketCapUsd: number | null;
  change24hPct: number | null;
  holderCount: number | null;
  memberCount: number | null;
  socials: { twitter?: string; telegram?: string; website?: string };
  /** Procedural-art recipe for the ticker (paint fallback only). */
  motif: string;
  hue: number;
  /** Community.chatEnabled (founder 2026-10-17: the backend chat is an
   *  opt-out toggle). false → no "Open chat" anywhere on this page: the back
   *  link names the community, and the CTA is the trading view instead.
   *  Absent → chat on (the column's default, and the demo cohort's). */
  chatEnabled?: boolean;
  /** The dev wallet (TokenLaunch.creatorAddress) — the Dev wallet tab. */
  creatorAddress?: string | null;
}

/** Trust the stored media type, fall back to the URL extension — the DEX
 *  screener hover card's exact rule, so the same banner never renders as a
 *  broken <img> here and a playing <video> there. */
function bannerIsVideo(d: CommunityProfileData): boolean {
  return (
    d.bannerMediaType === "video" || /\.(mp4|webm|mov)$/i.test(d.bannerUrl ?? "")
  );
}

const SOCIAL_PILL =
  "inline-flex items-center gap-1 px-2 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition";

function Stat({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-900/60 px-3 py-2.5">
      <div className={cn("text-[15px] font-extrabold tabular-nums text-white", valueClass)}>
        {value}
      </div>
      <div className="mt-0.5 text-[10.5px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </div>
    </div>
  );
}

export function CommunityProfile({ data }: { data: CommunityProfileData }) {
  const up = (data.change24hPct ?? 0) >= 0;
  const chatOn = data.chatEnabled !== false;
  const hasSocials = !!(
    data.socials.twitter || data.socials.telegram || data.socials.website
  );

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-16">
      {/* Back to /c/[mint] either way — that page is the community's public
          entry, and with the chat off it says so and offers the trading
          view. Only the LABEL depends on the chat: it must never promise a
          room the creator chose not to have. */}
      <Link
        href={`/c/${data.mint}`}
        className="mb-4 mt-4 inline-flex items-center gap-1.5 text-sm text-ink-400 transition hover:text-white"
      >
        <ArrowLeft size={16} /> {data.name} {chatOn ? "chat" : "community"}
      </Link>

      {/* Banner — the user profile's rounded plate. bannerUrl (image/GIF in
          an <img>, MP4 in a muted looping <video>) → token art blurred to a
          wide wash → the ticker's procedural hue gradient. */}
      <div className="relative w-full overflow-hidden rounded-2xl border border-white/10 bg-ink-800 aspect-[3/1]">
        {data.bannerUrl ? (
          bannerIsVideo(data) ? (
            <video
              src={data.bannerUrl}
              autoPlay
              muted
              loop
              playsInline
              className="absolute inset-0 h-full w-full object-cover"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.bannerUrl}
              alt={`${data.name} banner`}
              className="absolute inset-0 h-full w-full object-cover"
            />
          )
        ) : data.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={data.imageUrl}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full scale-125 object-cover opacity-70 blur-2xl"
          />
        ) : (
          <div
            className="h-full w-full"
            style={{
              background: `linear-gradient(135deg, hsl(${data.hue},40%,16%), hsl(${data.hue},28%,6%))`,
            }}
          />
        )}
        {/* Legibility vignette over every banner variant. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(to top, rgba(0,0,0,0.45), rgba(0,0,0,0) 45%)",
          }}
        />
      </div>

      {/* Stagger band — square token art half over the banner edge, the
          CTA right-aligned on the same eye-line (Open chat, or the trading
          view when the creator launched without a chat). */}
      <div className="flex items-end justify-between gap-3">
        <div className="relative -mt-12 ml-2 shrink-0">
          <span className="relative block h-24 w-24 overflow-hidden rounded-2xl bg-ink-900 ring-4 ring-ink-900">
            <CommunityArt
              ticker={data.ticker}
              motif={data.motif}
              hue={data.hue}
              imageUrl={data.imageUrl}
              tag="profile"
            />
          </span>
        </div>
        <div className="flex items-center gap-2 pt-3">
          {/* The + links the token's BACKEND CHAT (beta item 9, founder
              2026-10-23) — hidden when the creator launched without one.
              The trade CTA stays: the trading view is always there. */}
          <TokenChatPlus mint={data.mint} chatOn={chatOn} />
          <Link
            href={`/launchpad?tab=dex&v2=${data.mint}`}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-green-400/50 bg-green-400/10 px-3.5 text-sm font-semibold text-green-300 transition hover:bg-green-400/20"
          >
            <CandlestickChart size={14} /> Trade ${data.ticker}
          </Link>
        </div>
      </div>

      {/* Identity. */}
      <div className="mt-3 px-1">
        <h1 className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-2xl font-extrabold leading-tight text-white">
          <span className="min-w-0 truncate">{data.name}</span>
          <span className="shrink-0 text-base font-semibold text-ink-400">
            ${data.ticker}
          </span>
        </h1>

        {/* Creator row — @handle routes to a real profile only when the
            handle resolves to one (discovery's isReal rule). */}
        <div className="mt-2 flex items-center gap-2">
          {data.creator.handle ? (
            <>
              <Avatar
                src={data.creator.avatarUrl}
                alt={data.creator.handle}
                size={24}
                className="shrink-0 !rounded-lg ring-1 ring-ink-700"
              />
              {data.creator.isReal ? (
                <Link
                  href={`/profile/${data.creator.handle}`}
                  className="text-[13px] font-semibold text-blue-400 transition hover:underline"
                >
                  @{data.creator.handle}
                </Link>
              ) : (
                <span className="text-[13px] font-semibold text-ink-300">
                  @{data.creator.handle}
                </span>
              )}
              {data.badges.length > 0 && (
                <BadgeRow badges={data.badges} size={13} max={3} />
              )}
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-500">
              <Users size={13} /> Creator unknown
            </span>
          )}
        </div>
      </div>

      {/* Stat row — USD-first; every null is an honest "—". */}
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Market cap" value={formatUsdCompact(data.marketCapUsd)} />
        <Stat
          label="24h"
          value={
            data.change24hPct == null
              ? "—"
              : `${up ? "+" : ""}${data.change24hPct.toFixed(1)}%`
          }
          valueClass={
            data.change24hPct == null
              ? "text-ink-400"
              : up
                ? "text-green-400"
                : "text-rose-400"
          }
        />
        <Stat
          label="Holders"
          value={data.holderCount == null ? "—" : formatCompact(data.holderCount)}
        />
        <Stat
          label="Members"
          value={data.memberCount == null ? "—" : formatCompact(data.memberCount)}
        />
      </div>

      {/* The chart — a tap opens the semi-expanded trading dock for a quick
          trade (beta item 10). */}
      <TokenProfileChart mint={data.mint} ticker={data.ticker} />

      {/* Socials — the DEX rail's pill row; missing links simply hide. */}
      {hasSocials && (
        <div className="mt-4 flex flex-wrap items-center gap-1.5 px-1">
          {data.socials.twitter && (
            <a
              href={data.socials.twitter}
              target="_blank"
              rel="noopener noreferrer"
              className={SOCIAL_PILL}
            >
              <Twitter size={10} />
              Twitter
              <ExternalLink size={8} className="opacity-70" />
            </a>
          )}
          {data.socials.telegram && (
            <a
              href={data.socials.telegram}
              target="_blank"
              rel="noopener noreferrer"
              className={SOCIAL_PILL}
            >
              <Send size={10} />
              Telegram
              <ExternalLink size={8} className="opacity-70" />
            </a>
          )}
          {data.socials.website && (
            <a
              href={data.socials.website}
              target="_blank"
              rel="noopener noreferrer"
              className={SOCIAL_PILL}
            >
              <Globe2 size={10} />
              Website
              <ExternalLink size={8} className="opacity-70" />
            </a>
          )}
        </div>
      )}

      {/* Posts · Holders · Thesis · Dev wallet · Swaps (beta item 8). The
          description is the dev's write-up and lives in the Thesis tab now. */}
      <TokenProfileTabs
        mint={data.mint}
        ticker={data.ticker}
        creatorAddress={data.creatorAddress ?? null}
        creatorHandle={data.creator.isReal ? data.creator.handle : null}
        description={data.description}
      />
    </div>
  );
}

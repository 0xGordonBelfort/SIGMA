import Link from "next/link";
import {
  Trophy,
  BookOpen,
  ShoppingBag,
  Coins,
  Shirt,
  Lock,
  Sparkles,
  Calendar,
  Layers,
  Camera,
} from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import {
  computePointsForUser,
  computePointsForUsers,
  formatPoints,
  POINTS_PLAYBOOK,
} from "@/lib/points";
import { Avatar } from "@/components/ui/Avatar";
import { Card } from "@/components/ui/Card";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { CountdownClock } from "./CountdownClock";
import { RankSearch } from "./RankSearch";
import { ParachuteIcon } from "./ParachuteIcon";

export const dynamic = "force-dynamic";

export default async function ParlorPage() {
  const me = await getCurrentUser();

  // Resilient data fetch — each Prisma call wrapped so a DB blip
  // or computePoints regression can't 500 the entire page. We fall
  // back to an empty ranking + 0 points and continue rendering the
  // rest of the parlor chrome (playbook, store, etc.) so users
  // aren't dumped onto an XML error page.
  type RankedUser = {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    points: number;
  };
  let ranked: RankedUser[] = [];
  let dataFetchFailed = false;
  try {
    const allUsers = await prisma.user.findMany({
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
      },
    });
    const pointsMap = await computePointsForUsers(
      allUsers.map((u) => u.id)
    );
    ranked = allUsers
      .map((u) => ({ ...u, points: pointsMap.get(u.id) ?? 0 }))
      .sort(
        (a, b) =>
          b.points - a.points || a.username.localeCompare(b.username)
      );
  } catch (err) {
    console.error("[/parlor] leaderboard fetch failed:", err);
    dataFetchFailed = true;
  }
  const top = ranked.slice(0, 25);
  const myRank = me ? ranked.findIndex((u) => u.id === me.id) + 1 : null;
  let myPoints = 0;
  if (me) {
    try {
      myPoints = await computePointsForUser(me.id);
    } catch (err) {
      console.error("[/parlor] my-points fetch failed:", err);
      dataFetchFailed = true;
    }
  }

  return (
    <div>
      {/* Page header — sits above the two-column grid. */}
      <div className="mb-5">
        <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-2">
          <Trophy size={26} className="text-green-400" /> Points Parlor
        </h1>
        <p className="text-sm text-ink-400 mt-1">
          Build, post, host, refer — earn points toward the airdrop.
        </p>
      </div>

      {/* Data-fetch failure banner. Only renders when the leaderboard
          or my-points query above came back rejected; lets users
          know the data is incomplete instead of silently rendering
          an empty leaderboard (which would otherwise look identical
          to "no one has any points yet"). */}
      {dataFetchFailed && (
        <Card className="p-4 mb-5 text-sm text-amber-300 bg-amber-400/5 border-amber-400/40">
          We&apos;re having trouble loading points right now.
          The leaderboard may be incomplete — try refreshing in a moment.
        </Card>
      )}

      {/* Two-column layout — center 2/3, right sidebar 1/3 on lg+.
          Below lg the right column stacks under the leaderboard. */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* ── CENTER COLUMN ── */}
        <div className="lg:col-span-2 space-y-6">
          {/* Profile card */}
          {me && (
            <Card className="p-5 border border-ink-600">
              <div className="flex items-center gap-4">
                <Avatar
                  src={me.avatarUrl}
                  alt={me.username}
                  size={56}
                  className="!rounded-2xl"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-xs text-ink-400 font-bold uppercase tracking-wide">
                    Your standing
                  </div>
                  <div className="font-bold text-base truncate">
                    {me.displayName ?? me.username}
                  </div>
                  <div className="text-xs text-ink-400">@{me.username}</div>
                  {myRank && myRank > 0 && (
                    <div className="text-xs text-ink-300 mt-0.5">
                      Rank{" "}
                      <span className="font-bold text-white tabular-nums">
                        #{myRank.toLocaleString()}
                      </span>{" "}
                      of {ranked.length.toLocaleString()}
                    </div>
                  )}
                </div>
                <div className="text-right">
                  <div
                    className="text-3xl font-extrabold text-green-400 leading-none"
                    style={{
                      textShadow:
                        "0 0 8px rgba(74, 222, 128, 0.85), 0 0 16px rgba(74, 222, 128, 0.5)",
                    }}
                  >
                    {formatPoints(myPoints)}
                  </div>
                  <div className="text-[10px] uppercase tracking-widest text-ink-400 font-bold mt-1">
                    Points
                  </div>
                </div>
              </div>
            </Card>
          )}

          {/* Bitcoin Halving Airdrop — chip on the left, parachute
              + camera icons on the right, big countdown below.
              Headline + explanatory paragraph were dropped — the
              chip + icons + countdown carry the meaning. */}
          <section
            className="relative rounded-2xl border border-green-500/55 bg-black/80 p-5 lg:p-6"
            style={{
              boxShadow:
                "0 0 18px rgba(74, 222, 128, 0.22), inset 0 0 18px rgba(74, 222, 128, 0.07)",
            }}
          >
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-green-400/60 bg-green-500/10 px-2.5 py-1">
                <BitcoinGlyph size={13} className="text-green-400" />
                <span
                  className="text-[11px] uppercase tracking-widest font-extrabold text-green-300"
                  style={{
                    textShadow: "0 0 6px rgba(74, 222, 128, 0.7)",
                  }}
                >
                  Bitcoin Halving 2028
                </span>
              </div>
              {/* Three-icon group — Sigma diamond, parachute
                  (airdrop), camera (snapshot). Matching green tint
                  + parent drop-shadow filter so the three icons
                  read as one family. Diamond rendered with its own
                  glow off (`glow={false}`) since the parent filter
                  already applies the same halo to all three. */}
              <div
                className="flex items-center gap-2.5 shrink-0 text-green-300"
                style={{
                  filter:
                    "drop-shadow(0 0 5px rgba(74, 222, 128, 0.85)) drop-shadow(0 0 10px rgba(74, 222, 128, 0.45))",
                }}
              >
                <DiamondGlyph size={20} glow={false} />
                <ParachuteIcon size={22} strokeWidth={1.6} />
                <Camera size={20} strokeWidth={1.8} />
              </div>
            </div>

            <CountdownClock variant="bitcoin" />
          </section>

          {/* Top 25 leaderboard */}
          <section>
            <div className="flex items-baseline justify-between gap-3 mb-3">
              <h2 className="text-sm font-bold uppercase tracking-wider text-ink-300 flex items-center gap-2">
                <Trophy size={14} /> Top 25
              </h2>
              <span className="text-[11px] text-ink-400 italic">
                Updates every minute
              </span>
            </div>
            <div className="rounded-2xl border border-ink-600 overflow-hidden">
              <div className="flex items-center gap-3 px-3 py-2 bg-ink-900/60 border-b border-ink-700 text-[10px] font-bold uppercase tracking-widest text-ink-400">
                <span className="w-8 text-center">#</span>
                <span className="w-9" />
                <span className="flex-1">User</span>
                <span>Points</span>
              </div>
              {top.length === 0 ? (
                <div className="px-6 py-12 text-center text-ink-400 text-sm">
                  No engagement yet — be the first.
                </div>
              ) : (
                top.map((u, i) => (
                  <Link
                    key={u.id}
                    href={`/profile/${u.username}`}
                    className="flex items-center gap-3 px-3 py-2.5 hover:bg-ink-800/60 transition border-b border-ink-700 last:border-0"
                  >
                    <span
                      className={
                        "w-8 text-center font-extrabold text-sm " +
                        (i === 0
                          ? "text-yellow-400"
                          : i === 1
                            ? "text-zinc-200"
                            : i === 2
                              ? "text-amber-700"
                              : "text-ink-400")
                      }
                      style={
                        i < 3
                          ? {
                              textShadow:
                                "0 0 6px rgba(255, 220, 130, 0.5)",
                            }
                          : undefined
                      }
                    >
                      #{i + 1}
                    </span>
                    <Avatar
                      src={u.avatarUrl}
                      alt={u.username}
                      size={36}
                      className="!rounded-xl"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="font-bold truncate">@{u.username}</div>
                    </div>
                    <div
                      className="font-bold text-green-400 tabular-nums"
                      style={{
                        textShadow: "0 0 6px rgba(74, 222, 128, 0.6)",
                      }}
                    >
                      {formatPoints(u.points)}
                    </div>
                  </Link>
                ))
              )}
            </div>
          </section>

          {/* Find a user — search box. */}
          <section>
            <h2 className="text-sm font-bold uppercase tracking-wider text-ink-300 mb-3">
              Find your rank
            </h2>
            <RankSearch />
          </section>
        </div>

        {/* ── RIGHT COLUMN — Playbook + Store ── */}
        <div className="space-y-6">
          {/* Points Playbook — collapsible. Header label + chevron
              row stays visible when closed; the rate table itself
              is hidden behind the chevron toggle. */}
          <CollapsibleSection
            header={
              <h2 className="text-xs font-bold uppercase tracking-wider text-ink-300 flex items-center gap-2">
                <BookOpen size={12} /> Points Playbook
              </h2>
            }
          >
            <div className="rounded-2xl border border-ink-600 px-3 py-2.5 space-y-1.5">
              {POINTS_PLAYBOOK.map((row) => (
                <div
                  key={row.action}
                  className="flex items-center justify-between gap-2 text-[12px] py-0.5"
                >
                  <span className="text-ink-200 truncate">{row.action}</span>
                  <span
                    className="font-extrabold text-green-400 tabular-nums shrink-0"
                    style={{
                      textShadow: "0 0 5px rgba(74, 222, 128, 0.7)",
                    }}
                  >
                    +{row.value}
                  </span>
                </div>
              ))}
            </div>
          </CollapsibleSection>

          {/* Points Store — collapsible. Coming-Soon badge stays
              inside the header so it's still visible when closed. */}
          <CollapsibleSection
            header={
              <h2 className="text-xs font-bold uppercase tracking-wider text-ink-300 flex items-center gap-2">
                <ShoppingBag size={12} /> Points Store
                <span
                  className="text-[8px] uppercase font-bold tracking-wide px-1.5 py-0.5 rounded-full border border-green-400 text-green-400 bg-transparent"
                  style={{
                    textShadow: "0 0 6px rgba(74, 222, 128, 0.8)",
                    boxShadow: "0 0 6px rgba(74, 222, 128, 0.45)",
                  }}
                >
                  Coming Soon
                </span>
              </h2>
            }
          >
            <Card className="p-4 border border-ink-600 bg-gradient-to-b from-ink-900/30 to-black/60 relative">
              <div className="absolute top-3 right-3 inline-flex items-center gap-1.5 text-[10px] uppercase font-bold tracking-widest text-ink-400">
                <Lock size={10} />
                Locked
              </div>
              <p className="text-sm text-ink-200 max-w-prose pr-16 mb-3">
                Spend points on real-world rewards. Five redemption tracks
                at launch:
              </p>
              <div className="space-y-1.5">
                <RewardTile
                  icon={<Coins size={14} className="text-green-300" />}
                  title="Tokens"
                  subtitle="SOL, USDC, partner tokens"
                />
                <RewardTile
                  icon={<Shirt size={14} className="text-pink-300" />}
                  title="Merch"
                  subtitle="Sigma drops & swag"
                />
                <RewardTile
                  icon={<Calendar size={14} className="text-purple-300" />}
                  title="Exclusive events"
                  subtitle="Token-gated rooms & founder dinners"
                />
                <RewardTile
                  icon={<Layers size={14} className="text-blue-300" />}
                  title="Trading cards"
                  subtitle="Limited-edition Sigma collectibles"
                />
                <RewardTile
                  icon={<Sparkles size={14} className="text-yellow-300" />}
                  title="Special perks"
                  subtitle="Early access, priority features"
                />
              </div>
            </Card>
          </CollapsibleSection>
        </div>
      </div>
    </div>
  );
}

function RewardTile({
  icon,
  title,
  subtitle,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-3 py-2">
      <div className="flex items-center gap-1.5 text-sm font-bold text-white">
        {icon}
        {title}
      </div>
      <div className="text-[11px] text-ink-400 mt-0.5">{subtitle}</div>
    </div>
  );
}

/* ─── Bitcoin ₿ glyph — inline SVG, no extra deps ─── */
function BitcoinGlyph({
  size = 14,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.18" />
      <path
        d="M9 6.5h5.5c1.5 0 2.5 1 2.5 2.5s-1 2.5-2.5 2.5H9V6.5zM9 11.5h6c1.6 0 2.7 1.1 2.7 2.7s-1.1 2.8-2.7 2.8H9v-5.5z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M11 4.5v3M11 16.5v3M13.5 4.5v3M13.5 16.5v3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

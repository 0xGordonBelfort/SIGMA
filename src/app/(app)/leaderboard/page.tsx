// Diamond Leaderboard — the consolidated points destination (the nav PTS
// pill routes here).
//
// DESIGN: this page is the page-scale twin of
// src/components/callouts/CalloutLeaderboardModal.tsx. The whole surface
// is ONE charcoal panel in that modal's grammar rather than a stack of
// decorated bands:
//
//   • frame  — rounded-3xl, border-ink-700, bg-ink-950 (the recessed
//     well), one soft black drop shadow. No glow, no gradient, no
//     corner brackets. The panel frame itself stays charcoal; the only
//     green borders on the page are the four countdown CELLS (see
//     SECTION 1) — one rounded-square rim each, not the old glowing
//     hero and no longer a single box around the whole clock.
//   • header — a strip, not a boxed banner: icon tiles + mono uppercase
//     title at tracking-[0.18em] + one muted line, closed by a
//     border-b border-white/10 hairline. Three green icon tiles
//     (diamond / camera / parachute) say what this board is about; the
//     copy deliberately does not re-explain them. The clock tile that
//     used to close the row is gone — the countdown owns its own
//     section below, so the tile was saying it twice.
//   • sections — separated by the same white/10 hairline and labelled
//     with the modal's footer-strip micro-type, so the rhythm is
//     header → rule → content, top to bottom.
//   • rows    — the modal's row vocabulary, which was copied FROM this
//     page originally: medal tones for 1–3, viewer green ring + "You"
//     chip, Avatar 34 square-rounded. Each row now also carries a ⋯
//     share menu (RowShareMenu), placed as a SIBLING of the row's
//     <Link> rather than inside it — no <button> in an <a>.
//
// Green is spent only where it means something: the header icons, the
// countdown cell rims, the points values, and the viewer's own row.
// Every large surface is charcoal (ink-950 well / ink-800 surface /
// ink-700 structural border / white-10 hairline). Zero pure-black
// fills remain on this page.
//
// Data sources are unchanged — the same resilient computePoints scan
// behind unstable_cache — nothing here is demo filler:
//   • Leaderboard : prisma.user.findMany + computePointsForUsers
//     (60s unstable_cache, matches the "Updates every minute" label).
//   • Viewer row  : the viewer's id matched against that same list.
//   • Countdown   : CountdownClock (halving target Apr 13 2028,
//     7 PM ET — same math the parlor used).

import Link from "next/link";
import { Camera } from "lucide-react";
import { BoardPhone } from "@/components/leaderboard/phone/BoardPhone";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { getMaxAiAccess } from "@/lib/connected-apps/access";
import { likelyPhone } from "@/lib/likelyPhone";
import { formatPoints } from "@/lib/points";
// The ranked scan lives in the shared lib now (Max AI's router
// answers leaderboard questions from the same query) — this page
// keeps the 60s-cached flavor it has always used.
import {
  getRankedLeaderboard,
  mergeDemoLeaderboardRows,
  type RankedUser,
} from "@/lib/points-leaderboard";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { CountdownClock } from "./CountdownClock";
import { RowShareMenu } from "./RowShareMenu";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { ParachuteGlyph } from "@/components/ui/ParachuteGlyph";
import { isDemoCohortHandle } from "@/lib/mock-content";
import { getDemoMode } from "@/lib/demoModeServer";
import { EmptyMark } from "@/components/ui/EmptyList";

export const dynamic = "force-dynamic";

/** A phone has its own page (components/leaderboard/phone), with this board in it as one of
 *  many; a desktop has the board below. */
export default async function LeaderboardPage() {
  const onPhone = await likelyPhone();
  const user = await getCurrentUser();
  const [{ unlocked }, badges] = await Promise.all([getMaxAiAccess(user), user ? getBadgesForUsers([user.id]).catch(() => null) : null]);
  const phone = (
    <BoardPhone
      maxUnlocked={unlocked}
      me={
        user && {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
          badges: badges?.get(user.id) ?? [],
          joinedAt: user.createdAt.getTime(),
        }
      }
    />
  );
  // A browser that calls itself a phone's has the phone's page at any width, and none of the
  // desktop's reads.
  return <TwoLayouts desktop={onPhone ? phone : <DesktopBoard />} phone={phone} likelyPhone={onPhone} />;
}

async function DesktopBoard() {
  const me = await getCurrentUser();
  // The viewer's demo switch, read once for this request. The cached scan
  // holds real rows only; the demo cohort is merged in below, per request.
  const demo = await getDemoMode();

  // Resilient data fetch — wrapped so a DB blip can't 500 the entire
  // page. Falls back to an empty leaderboard and continues rendering
  // the panel + banner.
  let ranked: RankedUser[] = [];
  let dataFetchFailed = false;
  try {
    ranked = mergeDemoLeaderboardRows(await getRankedLeaderboard(), demo);
  } catch (err) {
    console.error("[/leaderboard] leaderboard fetch failed:", err);
    dataFetchFailed = true;
  }
  const top = ranked.slice(0, 25);

  return (
    <div className="pb-10 mx-auto w-full max-w-2xl">
      {/* Data-fetch failure banner — visible only when the leaderboard
          query came back rejected. Sits OUTSIDE the panel: it is a
          page-level condition, not a section of the board. */}
      {dataFetchFailed && (
        <div className="mb-5 rounded-2xl border border-amber-400/40 bg-amber-400/5 px-4 py-3 text-sm text-amber-300">
          We&apos;re having trouble loading points right now. The
          leaderboard may be incomplete — try refreshing in a moment.
        </div>
      )}

      {/* ── THE PANEL ────────────────────────────────────────────
          One charcoal frame for the whole board, matching the callout
          modal's shell (rounded-3xl / border-ink-700 / bg-ink-950).
          The modal carries a faint green outer ring because it floats
          above a dimmed page; a full-page panel doesn't, so this one is
          pure shadow. */}
      <section
        className="overflow-hidden rounded-3xl border border-ink-700 bg-ink-950"
        style={{ boxShadow: "0 24px 60px rgba(0, 0, 0, 0.45)" }}
      >
        {/* ── HEADER STRIP ──────────────────────────────────────
            The reference's header, one-for-one: icon tile(s), mono
            uppercase title, one muted subtitle line, closed by a
            white/10 rule. Three tiles instead of one, in the SAME
            green treatment as the callout tile
            (border-green-400/30 / bg-green-500/10 / text-green-400):
            diamond, camera, parachute — left to right, the three things
            this board is about (the points you earn, the hosting that
            earns them, the airdrop they pay out in). They are the hint;
            the copy stays out of their way.

            The glyphs inherit the tile's text-green-400 through
            currentColor, so the tile owns the colour and no icon
            hard-codes one. DiamondGlyph runs with glow={false} — its
            drop-shadow halo is for the prominent surfaces (sidebar
            footer, profile header); next to a flat lucide Camera at
            15px it would just look like a different family. */}
        <div className="flex items-start gap-3 border-b border-white/10 px-5 py-4">
          <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
            {[
              {
                key: "points",
                node: <DiamondGlyph size={15} glow={false} />,
                label: "Diamond points",
              },
              { key: "hosting", node: <Camera size={15} />, label: "Hosting" },
              {
                key: "airdrop",
                node: <ParachuteGlyph size={15} />,
                label: "Halving airdrop",
              },
            ].map((i) => (
              <span
                key={i.key}
                title={i.label}
                aria-label={i.label}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400"
              >
                {i.node}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-ink-200">
              Diamond Leaderboard
            </h1>
            <p className="mt-1 text-[11px] leading-snug text-ink-500">
              Build, post, host, refer — every point counts.
            </p>
          </div>
        </div>

        {/* ── SECTION 1 — the halving countdown ─────────────────
            Kept in full (it is the page's anchor: every point on the
            board is racing this clock).

            THE GREEN BORDER IS PER TILE, NOT ONE FRAME. Each of the
            four countdown cells carries its own rounded-square green
            border (variant="outline"), which is what was asked for —
            an earlier pass read it as a single box around the whole
            clock and that box is now gone. Deliberately nothing else:
            no box-shadow glow, no radial wash, no corner brackets, no
            gradient.

            "outline" and not "bitcoin": that other value is not just a
            border — it adds an outer AND inset box-shadow halo per
            cell plus green glowing digits and labels, i.e. exactly the
            glow this pass removed. "outline" is border-colour only, so
            the digits stay white in their ink-800 cells.

            The dock/modal panel renders the identical treatment, so the
            two surfaces cannot drift on the element under review. */}
        <SectionStrip
          icon={<BitcoinGlyph size={12} className="text-ink-400" />}
          title="Bitcoin Halving 2028"
          meta="Apr 13, 2028 · 7 PM ET"
        />
        <div
          className="px-5 py-5"
          aria-label="Bitcoin halving airdrop countdown"
        >
          <div className="mx-auto w-full max-w-lg">
            <CountdownClock variant="outline" />
          </div>
          <p className="mx-auto mt-4 max-w-sm text-center text-[11px] leading-snug text-ink-500">
            Earn now, redeem at the halving.
          </p>
        </div>

        {/* ── SECTION 2 — the ranked board ──────────────────────── */}
        <SectionStrip title="Top 25" meta="Updates every minute" />
        <div className="px-4 py-4">
          {top.length === 0 ? (
            /* Empty state on the SAME ink-800 card as the populated
               rows, so the section keeps its shape either way and both
               states speak one colour language. Copy unchanged. */
            <div className="rounded-2xl border border-ink-700 bg-ink-800 px-6 py-10 text-center">
              <EmptyMark className="mb-6 lg:hidden" />
              <p className="text-sm text-ink-500">
                No engagement yet — be the first on the board.
              </p>
            </div>
          ) : (
            <RankedRows rows={top} viewerId={me?.id ?? null} demo={demo} />
          )}
        </div>

        {/* Footer strip — the reference's closing count. Real numbers
            (the board is the full user scan), so it only appears once
            there is something to count. */}
        {top.length > 0 && (
          <div className="border-t border-white/10 px-5 py-2.5 text-center font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-600">
            Top {top.length} of {ranked.length} ranked
          </div>
        )}
      </section>
    </div>
  );
}

/* ─── Ranked rows (1–25) ──────────────────────────────────────── */

/** Medal tints for ranks 1–3 — text color + a faint glow on the rank
 *  numeral only. Deliberately NOT a podium layout: the top three stay
 *  in the same rows as everyone else. */
const MEDAL_TONES = [
  { rank: "text-yellow-400", shadow: "0 0 8px rgba(250, 204, 21, 0.7)" },
  { rank: "text-zinc-200", shadow: "0 0 8px rgba(228, 228, 231, 0.6)" },
  { rank: "text-amber-500", shadow: "0 0 8px rgba(217, 119, 6, 0.6)" },
] as const;

function RankedRows({
  rows,
  viewerId,
  demo,
}: {
  rows: RankedUser[];
  viewerId: string | null;
  demo: boolean;
}) {
  return (
    /* SURFACE, not a hole. The card is ink-800 (#242429 — the two-tone
       system's SURFACE tone) sitting inside the panel's ink-950
       (#18181B) well, so the rows read as something laid ON the panel.
       the old translucent-black fill did this by darkening the well;
       on the ink scale the job is done by stepping UP. Dividers move to
       ink-700 (#34343C, the structural border-on-surface step) —
       ink-800 dividers on an ink-800 card would be invisible. */
    <div className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-800">
      <ul className="divide-y divide-ink-700">
        {rows.map((u, i) => {
          const medal = i < 3 ? MEDAL_TONES[i] : null;
          const isViewer = viewerId !== null && u.id === viewerId;
          return (
            /* NO NESTED INTERACTIVES. The ⋯ menu is a SIBLING of the
               <Link>, not a descendant: a <button> inside an <a> is
               invalid HTML and a known hydration trap in this repo. The
               <li> is the positioning context, the link fills it, and
               the menu is absolutely placed over the link's reserved
               right gutter (pr-12) so nothing overlaps the points. */
            <li key={u.id} className="relative">
              <LeaderRowShell
                href={`/profile/${u.username}`}
                linked={!isDemoCohortHandle(u.username, demo)}
                className={cn(
                  "flex items-center gap-3 py-2.5 pl-3.5 pr-12 transition-colors",
                  // Viewer's own row — green tint + inset ring so the
                  // highlight survives the list's shared dividers.
                  isViewer
                    ? "bg-green-500/[0.07] ring-1 ring-inset ring-green-400/40 hover:bg-green-500/[0.1]"
                    : "hover:bg-green-500/[0.04]"
                )}
              >
                <span
                  className={cn(
                    "w-8 text-center font-extrabold text-[13px] tabular-nums shrink-0",
                    medal ? medal.rank : "text-ink-400"
                  )}
                  style={medal ? { textShadow: medal.shadow } : undefined}
                >
                  #{i + 1}
                </span>
                <Avatar
                  src={u.avatarUrl}
                  alt={u.username}
                  size={34}
                  className="!rounded-lg shrink-0"
                />
                <span className="flex-1 min-w-0 flex items-center gap-2">
                  <span className="min-w-0 truncate font-bold text-[13px]">
                    @{u.username}
                  </span>
                  {isViewer && (
                    <span className="shrink-0 inline-flex items-center px-1.5 py-px rounded-full border border-green-400/50 bg-green-500/10 text-[9px] uppercase tracking-[0.15em] font-bold text-green-300">
                      You
                    </span>
                  )}
                </span>
                <span
                  className="shrink-0 font-extrabold text-green-400 tabular-nums text-[13px]"
                  style={{
                    textShadow: "0 0 6px rgba(74, 222, 128, 0.55)",
                  }}
                >
                  {formatPoints(u.points)}
                </span>
              </LeaderRowShell>
              {/* Sibling of the Link — the row's ⋯ share menu. Points
                  are exact here (not the abbreviated pill value) so the
                  share text carries the real number. */}
              <div className="absolute right-1.5 top-1/2 -translate-y-1/2">
                <RowShareMenu
                  row={{
                    rank: i + 1,
                    username: u.username,
                    avatarUrl: u.avatarUrl,
                    points: u.points,
                  }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ─── Building blocks ─────────────────────────────────────────── */

/** In-panel section rule — the divider between the panel's zones.
 *  Typography is the reference modal's footer strip (mono, 9px,
 *  extrabold, tracking-[0.14em]) so every label in the panel belongs to
 *  one type system, and the white/10 hairline is the same rule the
 *  header closes with. */
function SectionStrip({
  icon,
  title,
  meta,
}: {
  icon?: React.ReactNode;
  title: string;
  meta?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-white/[0.02] px-5 py-2.5">
      <h2 className="inline-flex min-w-0 items-center gap-2 font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-300">
        {icon && <span className="shrink-0">{icon}</span>}
        <span className="truncate">{title}</span>
      </h2>
      {meta && (
        <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-600">
          {meta}
        </span>
      )}
    </div>
  );
}

/* ParachuteGlyph moved to @/components/ui/ParachuteGlyph (imported at the
 * top of this file). It was page-local while this page was its only
 * caller; the third caller — loading.tsx and the dock/modal panel — is
 * what earned it a place on the shared glyph shelf. BitcoinGlyph below
 * stays local under that same rule: this page is still its only caller. */

/** Bitcoin ₿ glyph — inline SVG, no extra deps. Rendered in an ink tone
 *  inside the countdown's label strip: the halving tie-in is structural
 *  information, not an accent. */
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

/** Row shell. DEMO COHORT ROWS DO NOT LINK: the seeded personas have no
 *  User row (the database is frozen), so /profile/<handle> notFound()s —
 *  a clickable 404 on stage is worse than a row that simply is not a
 *  link. Real users keep their link. isDemoCohortHandle follows the
 *  viewer's demo switch, so with it off every row links exactly as
 *  before. */
function LeaderRowShell({
  href,
  linked,
  className,
  children,
}: {
  href: string;
  linked: boolean;
  className: string;
  children: React.ReactNode;
}) {
  if (!linked) return <div className={className}>{children}</div>;
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}

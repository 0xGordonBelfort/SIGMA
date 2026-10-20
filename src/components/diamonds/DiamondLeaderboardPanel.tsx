"use client";

// DiamondLeaderboardPanel — the Diamond Leaderboard as a CLIENT panel, so
// the footer's counter bar can show the board in the Docking Station (orb
// present) or in a modal (orb absent) instead of navigating the whole app
// away from what the user was doing.
//
// ONE content component, TWO shells: <DiamondLeaderboardDockView> wraps it
// in DockTakeoverFrame, <DiamondLeaderboardModal> (below) wraps it in
// TakeoverModalShell. Neither shell knows anything about the board, and the
// board knows nothing about either shell — so the two presentations cannot
// drift.
//
// The /leaderboard PAGE is untouched and stays the route: it is the
// deep-linkable URL, the cmd-click destination from the counter bar, and
// the server-rendered fallback. This panel is its client twin, and it is
// deliberately laid out in the SAME grammar as the page's redesign:
//
//   • header strip — the page's three green icon tiles (diamond /
//     camera / parachute, left to right) in the page's exact tile
//     treatment, plus the page's one muted line. The TITLE is absent:
//     both shells already name the surface (the dock frame's label bar,
//     the modal shell's <h2>), and printing "Diamond Leaderboard" twice
//     in a 520px column reads as a bug, not as parity.
//   • countdown  — the same CountdownClock, with a green border on EACH
//     of the four cells (see THE COUNTDOWN BORDER below).
//   • rows       — charcoal on the ink scale: ink-800 card inside the
//     shells' ink-950 well, ink-700 dividers, medal tones for 1–3,
//     viewer green ring + "You" chip, Avatar 34 square-rounded, and the
//     page's ⋯ RowShareMenu on every row.
//
// NO NESTED INTERACTIVES: the row is a <Link>, and its ⋯ menu is a
// SIBLING of that link (the <li> is the positioning context, the menu is
// absolutely placed in the link's reserved right gutter). A <button>
// inside an <a> is invalid HTML and a known hydration trap in this repo.
//
// HONEST DATA ONLY: GET /api/points/leaderboard?limit=25 — the same
// computePointsForUsers scan the page renders (the route sorts every user
// by real engagement points and returns the viewer's true rank). No
// fixtures, no DEMO_MODE cohort: an empty database shows the empty state.
// Every ⋯ action is real too — RowShareMenu's Post goes to POST
// /api/posts (prisma.post.create), Quote Post to the shared quote
// composer, Send via DM to the real DM share sheet, Copy to the
// clipboard.

import { useEffect, useState } from "react";
import Link from "next/link";
import { Camera } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { ParachuteGlyph } from "@/components/ui/ParachuteGlyph";
import { formatPoints } from "@/lib/points";
import { TakeoverModalShell } from "@/components/dock/useDockOrModal";
import { CountdownClock } from "@/app/(app)/leaderboard/CountdownClock";
// The page's row menu, imported rather than re-implemented. Reaching into
// the route folder for a leaf component is the established pattern in this
// very file (CountdownClock above comes from the same place), and it is
// the right call here: RowShareMenu is a "use client" leaf with no server
// imports, so the twin surfaces share ONE definition of what a row can do
// instead of two lists that drift.
import { RowShareMenu } from "@/app/(app)/leaderboard/RowShareMenu";
import { isDemoCohortHandle } from "@/lib/mock-content";
import { useDemoMode } from "@/components/beta/DemoModeContext";

/** Mirrors the shape of GET /api/points/leaderboard. Redeclared rather
 *  than imported (the house pattern — see CalloutLeaderRow vs the callouts
 *  route) so no client bundle reaches into a server route module. Keep the
 *  two in sync. */
interface LeaderboardRow {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  points: number;
}
interface LeaderboardViewer {
  id: string;
  username: string;
  rank: number | null;
  points: number | null;
}

/** Medal tints for ranks 1–3 — text color + a faint glow on the rank
 *  numeral only. Deliberately NOT a podium: the top three sit in the same
 *  rows as everyone else (the /leaderboard page's rule). */
const MEDAL_TONES = [
  { rank: "text-yellow-400", shadow: "0 0 8px rgba(250, 204, 21, 0.7)" },
  { rank: "text-zinc-200", shadow: "0 0 8px rgba(228, 228, 231, 0.6)" },
  { rank: "text-amber-500", shadow: "0 0 8px rgba(217, 119, 6, 0.6)" },
] as const;

const LIMIT = 25;

/** The page's header tiles, in the page's order and its exact tile class:
 *  the points you earn, the hosting that earns them, the airdrop they pay
 *  out in. They are the hint about what the board rewards; the copy next
 *  to them deliberately does not re-explain them.
 *
 *  Every glyph inherits the tile's text-green-400 via currentColor — the
 *  tile owns the colour, no icon hard-codes one. DiamondGlyph is
 *  glow={false} for the same reason it is on the page: its halo belongs
 *  to the big surfaces, and beside a flat lucide Camera at 15px it would
 *  read as a different icon family.
 *
 *  The page's loading.tsx skeleton renders this same trio inline — all
 *  three surfaces move together or the header flashes on every load. */
const HEADER_TILES = [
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
] as const;

const TILE_CLASS =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400";

export function DiamondLeaderboardPanel() {
  // The viewer's demo switch — only decides whether a persona row links (the
  // route already merged the cohort, or not, from the same switch).
  const demo = useDemoMode();
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [total, setTotal] = useState(0);
  const [viewer, setViewer] = useState<LeaderboardViewer | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Fetch on MOUNT, not on an `open` prop: both shells mount this panel
  // only while they are showing, so mounting is the open event. A closed
  // surface costs nothing.
  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/points/leaderboard?limit=${LIMIT}`, {
      cache: "no-store",
      signal: ac.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as {
          top?: LeaderboardRow[];
          totalUsers?: number;
          me?: LeaderboardViewer | null;
        };
      })
      .then((d) => {
        setRows(Array.isArray(d.top) ? d.top : []);
        setTotal(typeof d.totalUsers === "number" ? d.totalUsers : 0);
        setViewer(d.me ?? null);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        console.error("[DiamondLeaderboardPanel] load failed:", e);
        setRows([]);
        setTotal(0);
        // Same voice as the page's data-fetch banner: say the numbers are
        // missing rather than rendering a plausible-looking zero board.
        setError("We're having trouble loading points right now.");
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, []);

  const viewerId = viewer?.id ?? null;
  // The viewer strip only earns its place when the viewer is ranked but
  // NOT visible in the slice above it — otherwise it repeats a row that is
  // already on screen with a green ring around it.
  const showViewerStrip =
    viewer !== null &&
    viewer.rank !== null &&
    viewer.rank > 0 &&
    !rows.some((r) => r.id === viewer.id);

  return (
    // Fragment, not a wrapper: in the modal shell these become direct
    // children of the flex column, so the board scrolls and the footer
    // strip stays pinned (the callout board's shape). In the dock frame
    // they simply stack inside the frame's own scroll region.
    <>
      {/* ── HEADER STRIP ─────────────────────────────────────────────
          The page's header, minus the title its shells already print:
          three green tiles + one muted line, closed by the same
          white/10 hairline every section rule below uses. */}
      <div className="flex shrink-0 items-center gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex shrink-0 items-center gap-1.5">
          {HEADER_TILES.map((t) => (
            <span
              key={t.key}
              title={t.label}
              aria-label={t.label}
              className={TILE_CLASS}
            >
              {t.node}
            </span>
          ))}
        </div>
        <p className="min-w-0 flex-1 text-[11px] leading-snug text-ink-500">
          Build, post, host, refer — every point counts.
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Each countdown CELL is rimmed green, with no halo and white
            digits — CountdownClock's "outline" variant. (An earlier pass
            did this from here with `[&>div>div]:!border-green-500/60`,
            which would have silently reverted to the neutral ink border
            the moment that component gained a wrapper element.) */}
        <SectionStrip title="Bitcoin Halving 2028" meta="Apr 13, 2028 · 7 PM ET" />
        <div className="px-4 py-4" aria-label="Bitcoin halving airdrop countdown">
          <div className="mx-auto w-full max-w-lg">
            <CountdownClock variant="outline" />
          </div>
          <p className="mx-auto mt-3 max-w-sm text-center text-[11px] leading-snug text-ink-500">
            Earn now, redeem at the halving.
          </p>
        </div>

        {/* ── SECTION 2 — the ranked board ─────────────────────────── */}
        <SectionStrip title={`Top ${LIMIT}`} meta="Updates every minute" />
        <div className="px-3 py-3">
          {loading ? (
            <p className="py-10 text-center text-sm text-ink-500">
              Loading the board…
            </p>
          ) : error ? (
            <p className="py-10 text-center text-sm text-ink-400">{error}</p>
          ) : rows.length === 0 ? (
            /* HONEST EMPTY STATE — the page's copy, unchanged. */
            <div className="px-6 py-10 text-center">
              <p className="text-sm text-ink-500">
                No engagement yet — be the first on the board.
              </p>
            </div>
          ) : (
            /* SURFACE, not a hole — the page's rule. The card is ink-800
               (#242429, the two-tone system's SURFACE tone) sitting inside
               the shell's ink-950 (#18181B) well, so the rows read as
               something laid ON the panel; the previous translucent fill
               did that by darkening the well instead, which is why it
               went dead flat against the charcoal shells. Dividers step to
               ink-700 (#34343C) — ink-800 dividers on an ink-800 card
               would be invisible. */
            <ol className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 divide-y divide-ink-700">
              {rows.map((r, i) => (
                <LeaderRow
                  key={r.id}
                  row={r}
                  rank={i + 1}
                  isViewer={viewerId !== null && r.id === viewerId}
                  demo={demo}
                />
              ))}
            </ol>
          )}

          {showViewerStrip && viewer && (
            <div className="mt-2 flex items-center gap-2 rounded-xl border border-green-400/40 bg-green-500/[0.07] px-3 py-2">
              <span className="font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-green-300">
                You
              </span>
              <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-white">
                @{viewer.username}
              </span>
              <span className="shrink-0 text-[11px] font-semibold tabular-nums text-green-400/80">
                #{viewer.rank?.toLocaleString()}
                <span className="text-green-400/40"> / {total.toLocaleString()}</span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-extrabold tabular-nums text-green-300">
                <DiamondGlyph size={12} glow={false} />
                {formatPoints(viewer.points ?? 0)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Footer strip — the page's closing count, plus the route out.
          The /leaderboard page stays the full, deep-linkable board. */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/10 px-4 py-2.5">
        <span className="font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-600">
          {rows.length > 0
            ? `Top ${rows.length} of ${total.toLocaleString()} ranked`
            : "Diamond points"}
        </span>
        <Link
          href="/leaderboard"
          className="shrink-0 font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-green-400/80 transition hover:text-green-300"
        >
          Full board →
        </Link>
      </div>
    </>
  );
}

/* ─── The modal presentation ──────────────────────────────────────────── */

/** Fallback shell for every surface WITHOUT a Docking Station column
 *  (< 1200px, or a non-dock route): the same panel in the app's desktop
 *  modal recipe. Renders nothing while closed, so the panel's fetch only
 *  fires when it is actually shown.
 *
 *  No `subtitle` here on purpose — the panel's own header strip carries
 *  that line (next to the three tiles), and the shell would otherwise
 *  print it twice, one row above itself. */
export function DiamondLeaderboardModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <TakeoverModalShell
      icon={<DiamondGlyph size={15} glow={false} />}
      title="Diamond Leaderboard"
      ariaLabel="Diamond leaderboard"
      onClose={onClose}
    >
      <DiamondLeaderboardPanel />
    </TakeoverModalShell>
  );
}

/* ─── Building blocks (the /leaderboard page's vocabulary) ────────────── */

/** In-panel section rule — mono 9px extrabold on the same white/10
 *  hairline the shells' headers close with, so every label in the panel
 *  belongs to one type system. */
function SectionStrip({ title, meta }: { title: string; meta?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-white/[0.02] px-4 py-2.5">
      <h3 className="inline-flex min-w-0 items-center gap-2 font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-300">
        <span className="truncate">{title}</span>
      </h3>
      {meta && (
        <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-600">
          {meta}
        </span>
      )}
    </div>
  );
}

// The whole row is ONE <Link>, and the ⋯ menu is its SIBLING — never a
// descendant. A <button> nested in an <a> is invalid HTML and a known
// hydration trap in this repo, so the <li> is the positioning context,
// the link reserves a right gutter (pr-11) and the menu sits in it.
function LeaderRow({
  row,
  rank,
  isViewer,
  demo,
}: {
  row: LeaderboardRow;
  rank: number;
  isViewer: boolean;
  demo: boolean;
}) {
  const medal = rank <= 3 ? MEDAL_TONES[rank - 1] : null;
  return (
    <li className="relative">
      <LeaderRowShell
        href={`/profile/${row.username}`}
        linked={!isDemoCohortHandle(row.username, demo)}
        className={cn(
          "flex items-center gap-3 py-2.5 pl-3.5 pr-11 transition-colors",
          isViewer
            ? "bg-green-500/[0.07] ring-1 ring-inset ring-green-400/40 hover:bg-green-500/[0.1]"
            : "hover:bg-green-500/[0.04]"
        )}
      >
        <span
          className={cn(
            "w-8 shrink-0 text-center text-[13px] font-extrabold tabular-nums",
            medal ? medal.rank : "text-ink-400"
          )}
          style={medal ? { textShadow: medal.shadow } : undefined}
        >
          #{rank}
        </span>
        <Avatar
          src={row.avatarUrl}
          alt={row.username}
          size={34}
          className="!rounded-lg shrink-0"
        />
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span className="min-w-0 truncate text-[13px] font-bold text-white">
            @{row.username}
          </span>
          {isViewer && (
            <span className="inline-flex shrink-0 items-center rounded-full border border-green-400/50 bg-green-500/10 px-1.5 py-px text-[9px] font-bold uppercase tracking-[0.15em] text-green-300">
              You
            </span>
          )}
        </span>
        <span
          className="shrink-0 text-[13px] font-extrabold tabular-nums text-green-400"
          style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.55)" }}
        >
          {formatPoints(row.points)}
        </span>
      </LeaderRowShell>
      {/* Sibling of the Link — the page's ⋯ share menu, same actions
          (Post / Quote Post / Send via DM / Copy summary), all real.
          Points are passed EXACT (not the abbreviated pill value) so the
          share text carries the true number. */}
      <div className="absolute right-1 top-1/2 -translate-y-1/2">
        <RowShareMenu
          row={{
            rank,
            username: row.username,
            avatarUrl: row.avatarUrl,
            points: row.points,
          }}
        />
      </div>
    </li>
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

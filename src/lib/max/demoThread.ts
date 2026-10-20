// Max AI — the seeded demo conversation (the viewer's demo switch).
//
// WHY. Opening Max with no history shows the empty state: an orb, a heading,
// a boundary card and four starter chips. Honest, but it demonstrates nothing
// — a viewer sees a chat box and has to imagine the product. This module seeds
// a short, real exchange so the first thing anyone sees is Max doing the two
// things he actually does.
//
// EVERY LINE HERE IS SOMETHING MAX GENUINELY REPLIES. Nothing in this thread
// is a capability invented for the demo:
//
//   • The leaderboard answer is matchPointsRank's exact output shape
//     (intro → "Top 5 right now:" → numbered @handle + points → outro), with
//     the numbers READ from demoPointsLeaderboard() — the same cohort
//     fetchRankedLeaderboard merges and the /leaderboard page ranks. Ask Max
//     the same question live and you get the same five names at the same
//     totals.
//   • The board answer is matchTrendingLaunches' exact output shape, with the
//     rows READ from FAKE_SIGMA_LAUNCHES sorted by 24h volume — the same rows
//     the Terminal renders and the same ones getTrendingLaunchesForMax now
//     returns on a demo build (see ./demoPlatformData).
//   • The Super Chat answer is matchHowDoI's super-chat branch, verbatim.
//
// So there is no drift to police: change a persona's points or a token's
// market cap and this thread changes with it.
//
// NOT DEMONSTRATED, on purpose: nothing here implies streaming, voice output,
// wallet access, portfolio reads or trade execution. Voice exists (the header
// speaker toggle drives maxVoice) but it is the user's to switch on, so the
// seeded thread stays silent — replies are seeded, not "spoken", and the
// voice-mode effect only ever speaks messages that arrive AFTER mount.
//
// EMPTY unless `demo`. With the viewer's switch off MaxConsole starts at []
// and the empty state renders exactly as it does today.

import { demoLeaderboardForMax, demoTrendingForMax } from "./demoPlatformData";

/** Structural mirror of MaxAIModal's local ChatMessage. Redeclared rather
 *  than imported because that type is private to the component file. */
export interface DemoChatMessage {
  id: string;
  role: "max" | "user";
  body: string;
  ts: number;
}

/* ── Formatters lifted from router.ts ──────────────────────────────────
 * Kept byte-identical to `fmtUsdPrice` / `fmtUsdCompact` in
 * src/lib/max/router.ts so a seeded reply and a live reply print the same
 * number the same way. router.ts is the source of truth; if it changes,
 * change these. (They cannot be imported: router.ts pulls in platform-data,
 * which imports prisma, and this module is consumed by a client component.) */
function fmtUsdPrice(n: number): string {
  if (n >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n <= 0) return "$0";
  return `$${n.toFixed(Math.max(2, -Math.floor(Math.log10(n)) + 1))}`;
}

function fmtUsdCompact(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** matchPointsRank's reply, built from the canonical cohort. */
function leaderboardReply(demo: boolean): string | null {
  const rows = demoLeaderboardForMax(demo, 5);
  if (rows.length === 0) return null;
  const intro =
    "Points are how Sigma decides airdrop allocation at the next Bitcoin halving (April 2028). Every action on the platform earns them.";
  const outro =
    "Fastest ways to climb: hosting live spaces, getting pinned, referring active users. Open the green PTS pill in the bottom-left for the full Playbook + your current rank.";
  const top = rows
    .map((u, i) => `  ${i + 1}. @${u.username} — \`${u.points.toLocaleString()}\``)
    .join("\n");
  return [
    intro,
    "",
    `**Top ${rows.length === 1 ? "spot" : rows.length} right now:**`,
    top,
    "",
    outro,
  ].join("\n");
}

/** matchTrendingLaunches' reply, built from the Terminal's board. */
function trendingReply(demo: boolean): string | null {
  const launches = demoTrendingForMax(demo);
  if (launches.length === 0) return null;
  const list = launches
    .map((l) => {
      const stats = [
        l.priceUsd != null ? fmtUsdPrice(l.priceUsd) : null,
        l.marketCapUsd != null ? `${fmtUsdCompact(l.marketCapUsd)} mcap` : null,
        l.volume24hUsd != null ? `${fmtUsdCompact(l.volume24hUsd)} 24h vol` : null,
      ].filter(Boolean);
      const tail =
        stats.length > 0
          ? ` — \`${stats.join(" · ")}\``
          : " — *fresh on the curve, no indexer numbers yet*";
      return `• **$${l.ticker}** (${l.name})${tail}`;
    })
    .join("\n");
  return [
    launches.length === 1
      ? "One launch on the board right now:"
      : `Top ${launches.length} launches by 24h volume:`,
    "",
    list,
    "",
    "Open the **Terminal** for charts + the full board, or the token drawer in any live space to trade.",
  ].join("\n");
}

/** matchHowDoI's super-chat branch, verbatim. */
const SUPER_CHAT_REPLY =
  "In any live room, tap the **Σ** glyph in the chat composer to open the Super Chat composer. Pick an amount, optionally write a message, and the Super Chat lands in the room's pinned strip with a celebration.";

const MIN = 60_000;

/**
 * The seeded thread, oldest first. EMPTY unless demo.
 *
 * Timestamps are minutes-ago offsets from load so the hover-revealed times on
 * the bubbles read like a conversation that happened a few minutes ago rather
 * than all at the same instant.
 */
export function demoMaxThread(demo: boolean): DemoChatMessage[] {
  if (!demo) return [];

  const now = Date.now();
  const out: DemoChatMessage[] = [];
  const push = (
    id: string,
    role: "max" | "user",
    body: string,
    minsAgo: number
  ) => {
    out.push({ id: `demo-max-${id}`, role, body, ts: now - minsAgo * MIN });
  };

  // The three prompts below are chosen so each one REACHES the matcher whose
  // output is seeded beneath it — retype any of them into the composer and
  // Max produces the same answer:
  //   "what's trending right now?"        → matchTrendingLaunches
  //   "who's top of the points leaderboard?" → matchPointsRank
  //   "how do I super chat someone?"      → matchHowDoI (super-chat branch)
  const board = trendingReply(demo);
  if (board) {
    push("q1", "user", "what's trending right now?", 9);
    push("a1", "max", board, 9);
  }

  const leaders = leaderboardReply(demo);
  if (leaders) {
    push("q2", "user", "who's top of the points leaderboard?", 6);
    push("a2", "max", leaders, 6);
  }

  push("q3", "user", "how do I super chat someone?", 2);
  push("a3", "max", SUPER_CHAT_REPLY, 2);

  return out;
}

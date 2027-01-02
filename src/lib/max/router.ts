// Pattern-routed reply generator for Max AI. This is "intelligence
// shell" mode — keyword + intent matching that returns contextual
// replies in Max's voice. Will be replaced by a real LLM call once
// /api/max/chat upgrades from the router to model inference.
//
// Design rules:
//   • Every reply MUST sound like Max (see personality.ts). No
//     "I'd be happy to help!" filler. No "as an AI" disclaimers.
//   • Replies favor concrete specificity (named tickers, named
//     spaces) — sourced from REAL platform data (lib/max/
//     platform-data.ts) — and say "nothing live right now" when
//     the platform is genuinely quiet. Never a fixture name.
//   • Length: short by default (1-3 sentences). Longer is fine
//     when the question genuinely deserves it (how-to, overview).
//   • Inline markdown supported by the renderer: **bold**,
//     *italic*, `code`, raw URLs.
//
// Lore awareness: callers (the /api/max/chat route) preload the
// active Core Lore set and pass it via `opts.lore`. The router
// uses lore in two ways:
//   1. As an early-priority matcher — if the user's message
//      keyword-hits a lore entry's title or tags, the router
//      returns the entry's content as the reply (in Max's voice).
//      This lets the admin teach Max specific facts without
//      writing a new matcher.
//   2. As the system-prompt context — the route handler also
//      builds a system block from the lore (see lore.ts) and
//      stores it on the response meta. When the LLM swaps in,
//      that block becomes the LLM system prompt and the lore
//      lookups go through the model instead of through these
//      keyword matchers.
//
// All replies are pure functions of the user's last message. We
// don't yet thread chat history into the matching layer because
// the keyword router doesn't benefit from it; the LLM will.

import { MAX_FALLBACK_REPLY } from "@/components/max/personality";
// Pulls from the client-safe types module rather than `./lore`
// directly for the lore seam. NOTE: since the real-data wiring
// (2026-07) the router ALSO imports platform-data (→ prisma), so
// it is now server-only in practice — which matches reality: its
// only callers are the max chat/stage-chat routes and respond.ts,
// all server-side.
import {
  CATEGORY_META,
  type MaxLoreEntry,
} from "@/lib/max/lore-types";
// Real platform data — replaces the old MOCK_LIVE_SPACES /
// MOCK_TRENDING_PRESALES / MOCK_TOP_LEADERBOARD fixtures. Each
// fetcher is bounded (top 5), TTL-cached in-module (45s), and
// returns [] on both "genuinely nothing" and DB failure (logged
// there) — the matchers below phrase [] honestly instead of ever
// inventing a name.
import {
  getLiveSpacesForMax,
  getTrendingLaunchesForMax,
  getLeaderboardForMax,
} from "@/lib/max/platform-data";

/* ─── Public API ────────────────────────────────────────────────── */

export interface RouteOptions {
  /** Optional space-scoped context blurb (Co-Pilot mode) — the
   *  textarea content from the create-space form. When present, the
   *  router can lean on it as an extra signal; for now we just
   *  acknowledge it in the meta-about-Max replies. */
  spaceContext?: string;
  /** Active Core Lore entries — preloaded by the API route via the
   *  in-process cache (see lib/max/lore.ts). Passed as a list rather
   *  than a fetcher because the route layer is where DB access /
   *  caching lives; the router stays pure. Empty array is the safe
   *  default when no admin has authored lore yet. */
  lore?: MaxLoreEntry[];
  /** The demo switch for THIS reply — REQUIRED, so a caller cannot
   *  forget it. Only a private 1:1 surface (/api/max/chat) may pass
   *  the viewer's getDemoMode(); anything broadcast to a room or
   *  persisted (stage chat, @max mentions) passes false, so one
   *  viewer's fixtures never reach the others. */
  demo: boolean;
}

// Async since the real-data wiring: the live/trending/leaderboard
// matchers hit Prisma (through platform-data's 45s cache). Callers
// were already in async contexts (route handlers + respond.ts) —
// they just await now.
export async function routeReply(
  userMessage: string,
  opts: RouteOptions
): Promise<string> {
  const text = userMessage.trim();
  if (!text) return MAX_FALLBACK_REPLY;

  const lower = text.toLowerCase();
  const lore = opts.lore ?? [];
  // Try each matcher in order — first hit wins. Order matters:
  // greetings and meta-about-Max first; the lore matcher slots
  // BEFORE the broader pattern matchers because admin-curated
  // facts should always win over generic data-backed answers.
  const matchers: Array<
    (t: string, raw: string) => string | null | Promise<string | null>
  > = [
    matchGreeting,
    matchThanks,
    matchAboutMax,
    (t, raw) => matchLore(t, raw, lore),
    // How-to questions run BEFORE the live-board matcher: "how do I go
    // live?" must reach matchHowDoI's go-live instructions instead of
    // being hijacked into a live-rooms listing. matchHowDoI is strictly
    // anchored to "how do/can I …" / "how to …", so it can't steal
    // genuine what's-live questions.
    matchHowDoI,
    (t) => matchWhatsLive(t, opts.demo),
    (t) => matchTrendingLaunches(t, opts.demo),
    (t) => matchPointsRank(t, opts.demo),
    matchPlatformOverview,
    matchSpecificUserOrToken,
    (t, raw) => matchCoPilotContextNote(t, raw, opts.spaceContext),
  ];
  for (const m of matchers) {
    const reply = await m(lower, text);
    if (reply) return reply;
  }
  return matchFallback(text);
}

/* ─── Matchers ─────────────────────────────────────────────────── */

/** Casual greeting reply. The previous version re-introduced Max
 *  ("Hey. I spot winners early and help you level up.") on every
 *  "hi", which made Max read like a robot reciting his bio. The
 *  rewrite mirrors the user's energy instead:
 *
 *    user says "yo" / "sup"        → reply with yo-energy
 *    user says "good morning"      → reply with time-of-day
 *    user says "hi" / "hello"      → standard casual reply
 *    user says "hey"               → standard casual reply
 *
 *  None of the replies mention Max's name or describe his role —
 *  the modal header already shows that, and the user knows who
 *  they're talking to the moment they opened the chat. Saying
 *  "I'm Max" again on every "hey" reads like a chatbot, not a
 *  friend who's already in the room. */
function matchGreeting(t: string): string | null {
  // Time-of-day greetings — match in kind.
  if (/^good\s+morning\b/.test(t)) {
    return pick(["Morning.", "Morning. What's the move?", "Morning."]);
  }
  if (/^good\s+afternoon\b/.test(t)) {
    return pick(["Afternoon.", "Afternoon. What's good?"]);
  }
  if (/^good\s+evening\b/.test(t)) {
    return pick(["Evening.", "Evening. What's up?"]);
  }
  // Casual "yo / sup / wassup" — match the user's energy with a
  // shorter, slightly cooler reply.
  if (/^(yo|sup|wassup)\b/.test(t)) {
    return pick([
      "Yo.",
      "Sup.",
      "Yo. What's the move?",
      "What's good?",
      "Yo, what's up?",
    ]);
  }
  // Standard "hi / hello / hey" — short and friendly without
  // restating who he is.
  if (/^(hi|hello|hey|howdy)\b/.test(t)) {
    return pick([
      "Hey.",
      "Hey, what's up?",
      "Hey. What you working on?",
      "Hey. What's good?",
      "What's up?",
    ]);
  }
  return null;
}

function matchThanks(t: string): string | null {
  if (/(^|\s)(thanks|thank you|ty|appreciate)\b/.test(t)) {
    const lines = [
      "Anytime.",
      "All yours.",
      "Got you.",
      "On it whenever you need me.",
    ];
    return pick(lines);
  }
  return null;
}

function matchAboutMax(t: string): string | null {
  if (
    /\b(who are you|what are you|are you (human|real|an ai)|max ai|tell me about (yourself|max))\b/.test(
      t
    )
  ) {
    return [
      "I'm Maxx — Sigma's in-house companion. I keep tabs on every live space, every Pump.Max raise, every post and pin across the platform.",
      "Ask me what's happening, who's hosting what, how points work, or how to get more out of the app. I'm meant to feel like the friend who actually reads the release notes.",
    ].join(" ");
  }
  if (/\b(what can you do|capabilities|help me with)\b/.test(t)) {
    return [
      "Today I can help you with:",
      "",
      "• **Find live spaces** — by host, topic, or what's heating up right now",
      "• **Pump.Max scouting** — which raises are filling, which just launched",
      "• **Points + leaderboard** — your standing, how to climb, how the playbook works",
      "• **Platform how-to** — pinning, Co-Pilot, Super Chats, Sigma mechanics",
      "• **People + orgs** — who's worth following, what teams are shipping",
      "",
      "Try asking specifics. Vague gets vague answers; specific gets specific.",
    ].join("\n");
  }
  return null;
}

async function matchWhatsLive(t: string, demo: boolean): Promise<string | null> {
  // NO bare `live` alternative: it used to match the word "live"
  // anywhere in the message, hijacking every question that merely
  // contained it (and making all the specific alternatives below
  // dead). A bare "live"/"live?" message alone still lists the board.
  if (
    /^live[\s?!.]*$/.test(t) ||
    /\b(live\s+(space|now|right\s+now|rooms?)|what(?:'?s| is)\s+(live|happening|on|going on)|active\s+rooms?|who(?:'?s| is)\s+(live|hosting))\b/.test(
      t
    )
  ) {
    const spaces = await getLiveSpacesForMax(demo);
    // null = the DB blinked (platform-data logged it). Don't claim
    // the stage is empty when we simply couldn't see it.
    if (spaces === null) {
      return "Can't see the live board right now — connection blinked on my end. Give it a sec and ask me again.";
    }
    // Honest emptiness — genuinely no live rows. Never name a room
    // that doesn't exist.
    if (spaces.length === 0) {
      return "No live rooms right now — the stage is wide open. Hit **Live → Go Live** and I'll hype it.";
    }
    const list = spaces
      .map((s) => {
        const tunedIn =
          s.listeners != null && s.listeners > 0
            ? ` — \`${s.listeners.toLocaleString()} tuned in\``
            : "";
        return `• **@${s.host}** — *${s.title}*${tunedIn}`;
      })
      .join("\n");
    return [
      spaces.length === 1
        ? "One room live right now:"
        : `${spaces.length} rooms live right now:`,
      "",
      list,
      "",
      "Tap any card on the live feed to drop in.",
    ].join("\n");
  }
  return null;
}

async function matchTrendingLaunches(
  t: string,
  demo: boolean
): Promise<string | null> {
  if (
    /\b(trend(ing)?|hot|pump\.?max|presales?|raises?|drops?|launches?|new tokens?)\b/.test(
      t
    )
  ) {
    const launches = await getTrendingLaunchesForMax(demo);
    // null = DB failure (logged) — degraded, not "board is empty".
    if (launches === null) {
      return "Can't pull the board right now — my line to the data blinked. Give it a sec and ask me again.";
    }
    if (launches.length === 0) {
      return "Board's empty — no launches trading right now. First mover advantage is sitting right there: spin one up in the **Terminal** and it's instantly the top of my list.";
    }
    // Real indexer numbers only. A row can predate its first
    // aggregate sweep — print what exists, skip what doesn't.
    const list = launches
      .map((l) => {
        const stats = [
          l.priceUsd != null ? fmtUsdPrice(l.priceUsd) : null,
          l.marketCapUsd != null ? `${fmtUsdCompact(l.marketCapUsd)} mcap` : null,
          l.volume24hUsd != null
            ? `${fmtUsdCompact(l.volume24hUsd)} 24h vol`
            : null,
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
  return null;
}

async function matchPointsRank(t: string, demo: boolean): Promise<string | null> {
  if (
    /\b(points?|rank|leaderboard|standing|airdrop|halving|parlor|how (much|many) points|earn points)\b/.test(
      t
    )
  ) {
    const rows = await getLeaderboardForMax(demo);
    const intro =
      "Points are how Sigma decides airdrop allocation at the next Bitcoin halving (April 2028). Every action on the platform earns them.";
    const outro =
      "Fastest ways to climb: hosting live spaces, getting pinned, referring active users. Open the green PTS pill in the bottom-left for the full Playbook + your current rank.";
    if (rows === null) {
      // DB blip (logged in platform-data) — still teach the
      // mechanics, but say we can't see the board rather than
      // claiming it's empty.
      return [
        intro,
        "",
        "Can't see the board right now — give me a sec and ask again for the current top spots.",
        "",
        outro,
      ].join("\n");
    }
    if (rows.length === 0) {
      // Genuinely empty board — still teach the mechanics, just
      // don't invent a top three.
      return [
        intro,
        "",
        "The board's a clean slate right now — nobody's banked points yet, so everything you earn today is pure head start.",
        "",
        outro,
      ].join("\n");
    }
    const top = rows
      .map(
        (u, i) =>
          `  ${i + 1}. @${u.username} — \`${u.points.toLocaleString()}\``
      )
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
  return null;
}

/* ─── USD formatting for launch stats ──────────────────────────────
 * Compact, chat-friendly renderings of the indexer's real numbers.
 * Micro-cap token prices need sub-cent precision ($0.000042), while
 * mcap/volume read best abbreviated ($1.2M / $45.3K). */
function fmtUsdPrice(n: number): string {
  if (n >= 1) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n <= 0) return "$0";
  // Sub-$1: keep 2 significant digits without scientific notation.
  return `$${n.toFixed(Math.max(2, -Math.floor(Math.log10(n)) + 1))}`;
}

function fmtUsdCompact(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

function matchPlatformOverview(t: string): string | null {
  if (
    /\b(what (is|'?s) sigma|how does sigma work|tour|onboard|getting started|new (here|to sigma)|explain sigma)\b/.test(
      t
    )
  ) {
    return [
      "Sigma is a creator-first live audio/video platform built around one idea: **the live room is the unit of work**, not the post.",
      "",
      "The shape:",
      "",
      "• **Live spaces** — up to 4 equal hosts, video toggle per host, live chat. Where the real conversations happen.",
      "• **Pump.Max** — token launches that run as raises during a live space. Hosts pin them, viewers contribute, the curve fills.",
      "• **Posts + clips** — async surface for everything that wraps around the rooms.",
      "• **Points + airdrop** — every action earns points; snapshot at the 2028 halving decides token allocation.",
      "",
      "The bet: most platforms reward content; Sigma rewards being there.",
    ].join("\n");
  }
  return null;
}

function matchHowDoI(t: string): string | null {
  // Generic how-to pattern. Reply nudges them to be specific so we
  // don't fake an answer for an action we don't have a routine for.
  if (/^how (do|can) i\b/.test(t) || /^how to\b/.test(t)) {
    if (/\b(go live|host|start (a )?(space|room))\b/.test(t)) {
      return "Tap **Live** in the left nav, then **Go Live** in the top-right of the page. You'll get a setup screen — title, mode (audio or video), privacy, optional Co-Pilot. Pre-fill your wallet under Settings if you want Super Chats routed to it.";
    }
    if (/\b(pin|pinning)\b/.test(t)) {
      return "In a live room, tap the chart icon in the action bar to open the Pump.Max drawer. Each card has a **Pin** button — tap it to add the launch to the room's pinned drawer. The newest pin lands on the leftmost slot.";
    }
    if (/\b(super\s*chat|tip|donate)\b/.test(t)) {
      return "In any live room, tap the **Σ** glyph in the chat composer to open the Super Chat composer. Pick an amount, optionally write a message, and the Super Chat lands in the room's pinned strip with a celebration.";
    }
    if (/\b(co.?pilot|enable max)\b/.test(t)) {
      return "When you start a new space (Live → Go Live → Advanced), there's an **Enable Co-Pilot (Maxx AI)** toggle. Flip it on and you'll get a textarea to seed me with the conversation's intent — that context applies only to that space.";
    }
    return "Specific helps me help you — what action are you trying to take? Posting, going live, pinning, contributing to a raise, claiming points, something else?";
  }
  return null;
}

function matchSpecificUserOrToken(t: string, raw: string): string | null {
  // "@handle" or "$TICKER" mentions where the user is asking us to
  // look something up. Without live data we have to be honest.
  const userMatch = raw.match(/@([a-zA-Z0-9_]{2,32})/);
  const tickerMatch = raw.match(/\$([A-Z]{2,8})\b/);
  if (
    userMatch &&
    /\b(who is|tell me about|what(?:'?s| is)|show me|find|look up)\b/.test(t)
  ) {
    return `I don't have a live profile lookup wired in yet for **@${userMatch[1]}** — once the data layer is connected I'll pull their bio, points rank, recent rooms, and active orgs. For now you can open their profile directly.`;
  }
  if (
    tickerMatch &&
    /\b(price|chart|how (is|much)|what(?:'?s| is)|show me|trending)\b/.test(t)
  ) {
    return `I don't have a live price feed for **$${tickerMatch[1]}** wired in yet. Open the Pump.Max tab in any live room — if it's an active raise, it'll show there with the current curve.`;
  }
  return null;
}

/** Matcher that surfaces admin-curated Core Lore when the user's
 *  message overlaps with an entry's title, tags, OR content. Returns
 *  the entry's content (lightly framed) so the answer reads as Max
 *  speaking from knowledge rather than a chatbot reading a doc.
 *
 *  History: the first version of this matcher was too strict —
 *  required a 4+ char title word AND another signal. Lore titled
 *  "Earning Points" only scored 2 against "How do I earn points?",
 *  failed the threshold, and matchPointsRank ran instead with its
 *  canned reply. Admin lore was effectively invisible unless the
 *  title verbatim-matched the question.
 *
 *  The rewrite fixes that with three changes:
 *    1. Threshold dropped from 3 to 2 — a single strong signal
 *       (tag match OR title word match) is enough to fire.
 *    2. Prefix matching — "earn" in the question now matches
 *       "earning" in the title, and vice versa, instead of needing
 *       exact equality.
 *    3. Content scanning — the body text is searched too, with a
 *       small per-match weight so the body can push a borderline
 *       entry over the threshold without false-positiving on
 *       common words alone (we also gate body matches on 5+ chars
 *       so "the", "with", etc. don't pile up score).
 *
 *  When the LLM lands (see lib/max/llm.ts when wired), this matcher
 *  becomes a fallback for the offline path — the model reads the
 *  full lore set via the system-prompt block and synthesizes
 *  answers across multiple entries.
 *
 *  Ties go to the higher-priority entry (the lore list is already
 *  sorted pinned → priority → recency by the DB query, so iterating
 *  top-down with `>` on score gives the right precedence). */
function matchLore(
  t: string,
  raw: string,
  lore: MaxLoreEntry[]
): string | null {
  if (lore.length === 0) return null;

  // Pull a set of meaningful tokens out of the user's message.
  //   • 3+ char regular words — most question keywords.
  //   • $TICKER and @handle preserved verbatim so the lore tagged
  //     with "$DOGE2" hits when the user types "$DOGE2".
  const tickers = (raw.match(/\$[A-Z][A-Z0-9]+/g) ?? []).map((s) =>
    s.toLowerCase()
  );
  const handles = (raw.match(/@[a-zA-Z0-9_]+/g) ?? []).map((s) =>
    s.toLowerCase()
  );
  const words = t
    .replace(/[^a-z0-9$@_\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const userTokens = Array.from(
    new Set<string>([...words, ...tickers, ...handles])
  );

  /** Prefix-match: does any user token share a 4+ char prefix with
   *  the candidate word (or vice versa)? Catches the common case
   *  where the user types "earn" and the lore title says "earning",
   *  while still requiring enough overlap to avoid false positives
   *  on short prefixes ("the" matching "theory"). */
  function tokenMatchesWord(word: string): boolean {
    const w = word.toLowerCase();
    for (const tok of userTokens) {
      if (tok === w) return true;
      // Exact tickers/handles need exact match — `$DOGE` shouldn't
      // prefix-match `$DOGECOIN`. We detect those by their leading
      // `$` or `@` and skip prefix logic for them.
      if (tok.startsWith("$") || tok.startsWith("@")) continue;
      if (tok.length >= 4 && w.startsWith(tok)) return true;
      if (w.length >= 4 && tok.startsWith(w)) return true;
    }
    return false;
  }

  let best: { entry: MaxLoreEntry; score: number } | null = null;

  for (const entry of lore) {
    let score = 0;

    // Tag match — strong signal (admin's explicit "this lore is
    // about X" marker). Exact match because tags are tight enough
    // tokens that prefix logic would just confuse things.
    for (const tag of entry.tags) {
      const tagLower = tag.toLowerCase();
      if (userTokens.includes(tagLower)) score += 3;
    }

    // Title word match — moderate signal. 4+ char words only so
    // stopwords don't accidentally trigger lore. Prefix-matching
    // handles "earn" ↔ "earning" / "host" ↔ "hosting" / etc.
    const titleWords = entry.title
      .toLowerCase()
      .replace(/[^a-z0-9$@_\s-]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    for (const tw of titleWords) {
      if (tokenMatchesWord(tw)) score += 2;
    }

    // Content word match — weak per-match signal but cumulative.
    // 5+ char filter avoids piling up score on "the / and / for /
    // with / your". Capped at +3 total so a very long body can't
    // overwhelm a strong title/tag signal from a different entry.
    let contentScore = 0;
    const contentWords = entry.content
      .toLowerCase()
      .replace(/[^a-z0-9$@_\s-]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 5);
    const seenContentWords = new Set<string>();
    for (const cw of contentWords) {
      if (seenContentWords.has(cw)) continue;
      seenContentWords.add(cw);
      if (tokenMatchesWord(cw)) contentScore += 1;
    }
    score += Math.min(contentScore, 3);

    // Category-name hit — weak, but useful for broad questions
    // ("what about pump.max raises").
    const categoryWords = CATEGORY_META[entry.category].label
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    for (const cw of categoryWords) {
      if (tokenMatchesWord(cw)) score += 1;
    }

    // Threshold lowered from 3 → 2 so a single tag match OR a
    // single title-word match is enough. The content-score cap +
    // 5-char filter keeps this from over-triggering on questions
    // with shared stopwords.
    if (score >= 2 && (!best || score > best.score)) {
      best = { entry, score };
    }
  }

  if (!best) return null;

  // Frame the entry in Max's voice — short lead-in, then the
  // content. The lead-in varies by category so each reply doesn't
  // read identically.
  const lead =
    best.entry.category === "PUMP_MAX_PRESALE"
      ? "On that raise —"
      : best.entry.category === "PREDICTION_MARKET"
        ? "Here's how that market played out —"
        : best.entry.category === "MEME_COIN"
          ? "On that token —"
          : best.entry.category === "PERSONALITY"
            ? "On them —"
            : best.entry.category === "WHATS_WORKING"
              ? "Here's what's working there —"
              : best.entry.category === "WHATS_NOT_WORKING"
                ? "Here's what we've learned the hard way —"
                : best.entry.category === "PLATFORM_FEATURE"
                  ? "Here's how that works —"
                  : "Here's what I know —";
  return `${lead}\n\n${best.entry.content}`;
}

function matchCoPilotContextNote(
  _t: string,
  _raw: string,
  spaceContext?: string
): string | null {
  // No specific keyword trigger — only fires when the host has set
  // a space context AND we hit the bottom of the matcher chain. We
  // return null here so this matcher never blocks general replies;
  // the spaceContext signal is reserved for the LLM layer.
  if (!spaceContext) return null;
  return null;
}

function matchFallback(text: string): string {
  // Conversational fallback — don't pretend to know more than we do,
  // but stay in voice. Vary the response based on whether the user
  // asked a question or made a statement.
  const isQuestion = /[?]$/.test(text.trim());
  if (isQuestion) {
    const lines = [
      "Honest answer: I'd guess, and that's not what you want. Once I'm wired into the live platform data I'll have a real reply for that. What's the broader thing you're trying to figure out — I might know that.",
      "I don't have that one in my head yet. The categories I'm sharp on right now: live spaces, Pump.Max raises, points + leaderboard, and platform how-to. Which of those is closest?",
      "Not sure I can do that question justice yet. Can you reframe it — what are you trying to do or find?",
    ];
    return pick(lines);
  }
  const lines = [
    "Got you. Want me to find a live space, look at what's pumping, or break down how points work?",
    "Noted. What do you want me to dig up — live rooms, Pump.Max activity, points standings, or something else?",
    "Heard. Try asking me something specific and I'll point you somewhere useful.",
  ];
  return pick(lines);
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)] as T;
}

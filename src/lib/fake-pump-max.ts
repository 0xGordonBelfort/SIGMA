// DEMO-ONLY: fixture Pump.Max launches, gated behind DEMO_MODE
// (lib/demoMode). The Max Feed + the live-room Presale drawer render
// real Prisma-backed PUMP_MAX TokenLaunch rows and append these
// fixtures AFTER the real rows only while the kill switch is on;
// with DEMO_MODE off they disappear entirely. Search "FAKE_PUMP_MAX".
//
// Each card's `backgroundUrl` is a hand-built `data:image/svg+xml`
// data URL — bold, vibrant memecoin-style art rendered inline so the
// feed actually looks like Pump.fun / Solana memecoin launchpads
// instead of generic placeholder photography. No external CDN, no
// 404s, no CORS fuss; just fast SVG that ships in the JS bundle and
// renders instantly on the snap-scroll feed.
//
// Art recipe per card:
//   1. Vibrant 2-stop linear gradient background (the memecoin
//      palette — neon pink, lime green, electric purple, etc.)
//   2. A scatter of soft white "sparkle" circles for texture so the
//      gradient doesn't read flat.
//   3. A giant ticker watermark in the background at low opacity.
//   4. A large character mark — the marquee Pepe card uses a
//      hand-drawn classic Pepe-the-frog face (the user specifically
//      called this out: "classic green frog face, big head, meme
//      style — not a lizard bird"). Other cards use big unicode
//      emojis stamped at 720px so they read as bold meme coin
//      mascots (🦛, 🐕, 🐱, 🍌, 🗿, 👑) — not pixel-perfect like a
//      bespoke illustration but unmistakable as "this is a meme".
//   5. The ticker pinned over the bottom in extra-bold white text
//      so the ticker reads at glance.

export interface FakePumpMaxLaunch {
  id: string;
  ticker: string;
  name: string;
  description: string;
  /** Full-bleed background image — used as the card's hero. */
  backgroundUrl: string;
  /** SOL raised so far (out of PUMP_MAX.MAX_RAISE_SOL). */
  raisedSol: number;
  /** ISO date — used for the "started X min ago" footer label. */
  startedAt: string;
  /** Number of unique buyers — small social-proof line on the card. */
  buyers: number;
  /**
   * Lifecycle phase of the launch:
   *   • "presale" — bonding-curve raise still open. The card shows
   *     ONLY the meme art (no chart overlay, no LIVE pill) and the
   *     CTA is a blue "Contribute" button.
   *   • "live"    — the curve filled and the token is now trading.
   *     The card overlays the price chart on top of the meme art,
   *     shows the LIVE pill + market-stats pill in the top-left,
   *     and the CTA is a green "Buy" button.
   * Driving both states off a single field keeps the card pure —
   * `PumpMaxCard` just reads `launch.phase` and styles accordingly.
   */
  phase: "presale" | "live";
  /**
   * Live-phase analytics. Required when phase === "live"; ignored
   * (and typically omitted) on presale launches. Surfaced on the
   * card as a stats pill below the LIVE chip:
   *   • marketCapUsd — current market cap, displayed big + green
   *   • athUsd       — all-time-high market cap, smaller line below
   *   • change24hPct — 24h % change, signed (positive renders green,
   *                    negative renders red)
   */
  liveStats?: {
    marketCapUsd: number;
    athUsd: number;
    change24hPct: number;
  };
  creator: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string;
  };
}

/* ─── Art helpers ──────────────────────────────────────────────────
 *
 * encodeSvg — turn a raw SVG string into a `data:image/svg+xml,...`
 * URL the browser can render anywhere (including as an <img src>).
 *
 * We percent-encode the characters that actually break in the wild:
 *   `#`  — unescaped fragment marker, splits the URL at the first one
 *   `"`  — kills CSS `url("...")` parsing AND <img src="..."> attribute
 *          values, which was the bug causing the meme art not to
 *          render in earlier drafts
 *   `<`, `>`  — encoded so the SVG is safe even if it ever ends up
 *               inline in HTML (Reddit + a few RSS readers refuse to
 *               accept un-escaped angle brackets in src attributes)
 *   newlines  — collapsed to spaces so the URL stays on one line
 *
 * We deliberately do NOT encode `%` — our SVG strings use literal
 * `%23rrggbb` colour codes already, and double-encoding them breaks
 * the parser. As long as no other `%` appears in the SVG (it
 * doesn't), this is safe and keeps the URL readable.
 */
function encodeSvg(svg: string): string {
  const oneLine = svg.replace(/\s+/g, " ").trim();
  const encoded = oneLine
    .replace(/#/g, "%23")
    .replace(/"/g, "%22")
    .replace(/'/g, "%27")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E");
  return "data:image/svg+xml;utf8," + encoded;
}

/**
 * Generate a memecoin-style scatter of "sparkle" circles for the
 * background. Deterministic per seed so the same card always
 * renders the same constellation across rerenders.
 */
function sparkles(seed: number, count = 28): string {
  // Tiny LCG so we don't drag in a Math.seedrandom dependency.
  let s = seed;
  const rand = () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s / 0xffffffff;
  };
  let out = "";
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rand() * 900);
    const y = Math.floor(rand() * 1600);
    const r = 2 + Math.floor(rand() * 8);
    const o = 0.04 + rand() * 0.08;
    out += `<circle cx="${x}" cy="${y}" r="${r}" fill="white" opacity="${o.toFixed(2)}"/>`;
  }
  return out;
}

/**
 * Compose a memecoin card for any character that can be represented
 * by a single big unicode emoji (hippo, dog, cat, etc.). Pepe gets
 * its own bespoke `pepeArt()` helper below since the user
 * specifically asked for a real frog face, not an emoji proxy.
 */
function emojiArt(opts: {
  ticker: string;
  emoji: string;
  /** Two gradient stops for the background. Pick vibrant memecoin
   *  hues — neon pink, lime, cyan, etc. */
  bgFrom: string;
  bgTo: string;
  /** RNG seed so each card's sparkle constellation is unique. */
  seed: number;
  /** Optional rotation (degrees) for the emoji — adds attitude. */
  rotate?: number;
}): string {
  const rotate = opts.rotate ?? 0;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1600">
<defs>
<linearGradient id="bg" x1="0" x2="0" y1="0" y2="1">
<stop offset="0%" stop-color="${opts.bgFrom}"/>
<stop offset="100%" stop-color="${opts.bgTo}"/>
</linearGradient>
</defs>
<rect width="100%" height="100%" fill="url(#bg)"/>
${sparkles(opts.seed)}
<text x="450" y="540" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="220" font-weight="900" fill="white" opacity="0.08" letter-spacing="-6">$${opts.ticker}</text>
<g transform="translate(450 820) rotate(${rotate})">
<text x="0" y="180" text-anchor="middle" font-size="720" dominant-baseline="middle">${opts.emoji}</text>
</g>
<text x="450" y="1340" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="140" font-weight="900" fill="white" letter-spacing="-4">$${opts.ticker}</text>
</svg>`;
  return encodeSvg(svg);
}

/**
 * Hand-drawn classic Pepe-the-frog face — the marquee Pump.Max
 * launch. Big round green head, two oversized white eyeballs with
 * black pupils, heavy black outlines, pink-closed-mouth smirk.
 *
 * Hero treatment: rich purple→black vertical gradient (vivid violet
 * up top fading into pure black at the bottom) with a soft radial
 * purple glow behind the frog's head so he pops off the page. Same
 * sparkle constellation + ticker watermark as before — the goal is
 * for this card to read as the unmistakable "look at me" launch in
 * the snap-feed without any extra chrome.
 *
 * Built from primitive SVG shapes — ellipses for the head + cheeks,
 * circles for eyes/pupils, a curved path for the iconic smirk. No
 * external font reliance. Renders identically across every browser.
 */
function pepeArt(ticker: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1600">
<defs>
<linearGradient id="pepe-bg" x1="0" x2="0" y1="0" y2="1">
<stop offset="0%" stop-color="%23a855f7"/>
<stop offset="55%" stop-color="%234c1d95"/>
<stop offset="100%" stop-color="%23000000"/>
</linearGradient>
<radialGradient id="pepe-glow" cx="50%" cy="55%" r="45%">
<stop offset="0%" stop-color="%23c084fc" stop-opacity="0.55"/>
<stop offset="60%" stop-color="%237e22ce" stop-opacity="0.18"/>
<stop offset="100%" stop-color="%23000000" stop-opacity="0"/>
</radialGradient>
<radialGradient id="pepe-head" cx="50%" cy="40%" r="60%">
<stop offset="0%" stop-color="%2384cc16"/>
<stop offset="100%" stop-color="%2365a30d"/>
</radialGradient>
</defs>
<rect width="100%" height="100%" fill="url(#pepe-bg)"/>
${sparkles(13371337)}
<rect width="100%" height="100%" fill="url(#pepe-glow)"/>
<text x="450" y="540" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="200" font-weight="900" fill="white" opacity="0.1" letter-spacing="-6">$${ticker}</text>

<!-- Pepe head — big round green oval, the marquee silhouette -->
<g transform="translate(450 880)">
<ellipse cx="0" cy="0" rx="340" ry="300" fill="url(%23pepe-head)" stroke="black" stroke-width="14"/>

<!-- Cheeks — slightly darker green ovals lower on the face -->
<ellipse cx="-180" cy="120" rx="100" ry="70" fill="%2365a30d" opacity="0.5"/>
<ellipse cx="180" cy="120" rx="100" ry="70" fill="%2365a30d" opacity="0.5"/>

<!-- Eye whites — Pepe's signature oversized eyeballs -->
<circle cx="-130" cy="-80" r="120" fill="white" stroke="black" stroke-width="14"/>
<circle cx="130" cy="-80" r="120" fill="white" stroke="black" stroke-width="14"/>

<!-- Pupils — looking slightly down + inward, classic Pepe gaze -->
<circle cx="-105" cy="-50" r="40" fill="black"/>
<circle cx="155" cy="-50" r="40" fill="black"/>

<!-- Tiny shine highlights on the pupils (gives the face life) -->
<circle cx="-115" cy="-65" r="12" fill="white"/>
<circle cx="145" cy="-65" r="12" fill="white"/>

<!-- The iconic Pepe smirk — pink lips, gentle curve -->
<path d="M -160 130 Q 0 220 160 130 Q 100 180 0 180 Q -100 180 -160 130 Z" fill="%23ec4899" stroke="black" stroke-width="12" stroke-linejoin="round"/>

<!-- Lip line (the smirk's upper edge) -->
<path d="M -160 130 Q 0 165 160 130" fill="none" stroke="black" stroke-width="12" stroke-linecap="round"/>

<!-- Two nostrils — small dark dots above the smirk -->
<ellipse cx="-30" cy="80" rx="8" ry="14" fill="black"/>
<ellipse cx="30" cy="80" rx="8" ry="14" fill="black"/>
</g>

<text x="450" y="1340" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="140" font-weight="900" fill="white" letter-spacing="-4">$${ticker}</text>
</svg>`;
  return encodeSvg(svg);
}

/**
 * Tiny inline avatar — circle with a single character on a colored
 * background. Used for creator avatars across all cards so we don't
 * fall back to picsum for the small avatars either.
 */
function avatarArt(letter: string, bg: string, fg: string = "%23ffffff"): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
<rect width="200" height="200" fill="${bg}"/>
<text x="100" y="100" text-anchor="middle" dominant-baseline="central" font-family="Inter, system-ui, sans-serif" font-size="120" font-weight="900" fill="${fg}">${letter}</text>
</svg>`;
  return encodeSvg(svg);
}

/* ─── The fixture itself ──────────────────────────────────────────
 *
 * Seven cards. The first is the Pepe marquee per the design brief;
 * the rest are real-feeling memecoin tropes (Moo Deng, dogwifhat,
 * Lonely Cat, Banana Gang, Chad, the goblin king) so the snap-feed
 * reads as a believable Pump.Max launch board. */

export const FAKE_PUMP_MAX: FakePumpMaxLaunch[] = [
  {
    id: "__pm_vibing_pepe__",
    ticker: "VIBE",
    name: "Vibing Pepe",
    description:
      "The frog is back and he's just here for the vibes. No utility, no roadmap — just chill, ribbit, send it. The marquee launch on Pump.Max tonight.",
    backgroundUrl: pepeArt("VIBE"),
    // Vibing Pepe is the only "live" card — its bonding curve has
    // graduated, so the raise reads 60 / 60 SOL (100% full) and the
    // progress bar stays pinned at maxed-out. The card UI already
    // keeps the bar visible on live launches; this just makes the
    // numbers reflect the graduation.
    raisedSol: 60,
    startedAt: "2026-04-30T05:10:00.000Z",
    buyers: 127,
    // Marquee card has graduated off the bonding curve and is
    // actively trading — this drives the green "Buy" CTA + chart
    // overlay + LIVE pill + market-stats pill in PumpMaxCard.
    phase: "live",
    liveStats: {
      // Snapshot mock — current market cap, ATH, and 24h change.
      // Numbers chosen to feel like a healthy mid-cap pump.fun
      // launch: ~$2.84M cap, ATH ~$4.12M (so it's down off ATH),
      // and a positive 24h move so the stat reads green.
      marketCapUsd: 2_840_000,
      athUsd: 4_120_000,
      change24hPct: 12.4,
    },
    creator: {
      id: "__pm_user_kek_lord__",
      username: "keklord",
      displayName: "Kek Lord",
      avatarUrl: avatarArt("K", "%237e22ce"),
    },
  },
  {
    id: "__pm_moo_deng__",
    ticker: "MOODENG",
    name: "Moo Deng",
    description:
      "Bouncy baby pygmy hippo. Slippery floor, slippery price chart. Holders get pygmy hippo NFTs at every 100 SOL milestone.",
    backgroundUrl: emojiArt({
      ticker: "MOODENG",
      emoji: "🦛",
      bgFrom: "%23ec4899",
      bgTo: "%23f97316",
      seed: 0xd00d,
      rotate: -8,
    }),
    raisedSol: 38.4,
    startedAt: "2026-04-30T03:42:00.000Z",
    buyers: 822,
    phase: "presale",
    creator: {
      id: "__pm_user_zoo_dao__",
      username: "zoodao",
      displayName: "Zoo DAO",
      avatarUrl: avatarArt("Z", "%23ec4899"),
    },
  },
  {
    id: "__pm_dogwifhat__",
    ticker: "WIF",
    name: "Dog Wif Hat",
    description:
      "Just a good boy with a knitted pink beanie. No utility. No team tokens. Wif. Hat. Forever.",
    backgroundUrl: emojiArt({
      ticker: "WIF",
      emoji: "🐕",
      bgFrom: "%2306b6d4",
      bgTo: "%231d4ed8",
      seed: 0xc0ffee,
      rotate: 6,
    }),
    raisedSol: 57.3,
    startedAt: "2026-04-30T01:33:00.000Z",
    buyers: 2017,
    phase: "presale",
    creator: {
      id: "__pm_user_ser_woof__",
      username: "serwoof",
      displayName: "Ser Woof",
      avatarUrl: avatarArt("W", "%2306b6d4"),
    },
  },
  {
    id: "__pm_lonely_cat__",
    ticker: "LCAT",
    name: "Lonely Cat",
    description:
      "Memecoin for nocturnal degens. No utility, no roadmap, just vibes and one very tired cat staring at a chart.",
    backgroundUrl: emojiArt({
      ticker: "LCAT",
      emoji: "🐱",
      bgFrom: "%23581c87",
      bgTo: "%23be185d",
      seed: 0xfeed,
      rotate: -4,
    }),
    raisedSol: 18.7,
    startedAt: "2026-04-30T05:55:00.000Z",
    buyers: 312,
    phase: "presale",
    creator: {
      id: "__pm_user_meowmax__",
      username: "meowmax",
      displayName: "Meow Max",
      avatarUrl: avatarArt("M", "%23581c87"),
    },
  },
  {
    id: "__pm_banana_gang__",
    ticker: "NANA",
    name: "Banana Gang",
    description:
      "GM bananas. Slippery, yellow, undefeated. Stake $NANA to mint Banana Cards — IRL banana shipped to your door once a week.",
    backgroundUrl: emojiArt({
      ticker: "NANA",
      emoji: "🍌",
      bgFrom: "%23facc15",
      bgTo: "%23f97316",
      seed: 0xbabab,
      rotate: 14,
    }),
    raisedSol: 26.5,
    startedAt: "2026-04-30T04:18:00.000Z",
    buyers: 537,
    phase: "presale",
    creator: {
      id: "__pm_user_yelloman__",
      username: "yelloman",
      displayName: "Yelloman",
      avatarUrl: avatarArt("Y", "%23facc15", "%23000000"),
    },
  },
  {
    id: "__pm_giga_chad__",
    ticker: "CHAD",
    name: "Giga Chad",
    description:
      "Big jaw, big bag, bigger conviction. $CHAD is for the holders who buy the dip while their friends bicker on the timeline.",
    backgroundUrl: emojiArt({
      ticker: "CHAD",
      emoji: "🗿",
      bgFrom: "%23fb923c",
      bgTo: "%23dc2626",
      seed: 0xc4ad0,
      rotate: 0,
    }),
    raisedSol: 33.1,
    startedAt: "2026-04-30T02:05:00.000Z",
    buyers: 1109,
    phase: "presale",
    creator: {
      id: "__pm_user_chad_op__",
      username: "chadop",
      displayName: "Chad Op",
      avatarUrl: avatarArt("C", "%23dc2626"),
    },
  },
  {
    id: "__pm_goblin_king__",
    ticker: "GOBLIN",
    name: "Goblin King",
    description:
      "Goblin season is back. Stack $GOBLIN, raid the bonding curve, and buy yourself a tiny crown. Ohhhh you got that goblin energy.",
    backgroundUrl: emojiArt({
      ticker: "GOBLIN",
      emoji: "👑",
      bgFrom: "%2316a34a",
      bgTo: "%23052e16",
      seed: 0x900b,
      rotate: -6,
    }),
    raisedSol: 14.2,
    startedAt: "2026-04-30T05:48:00.000Z",
    buyers: 84,
    phase: "presale",
    creator: {
      id: "__pm_user_goblina__",
      username: "goblina",
      displayName: "Goblina",
      avatarUrl: avatarArt("G", "%2316a34a"),
    },
  },
];

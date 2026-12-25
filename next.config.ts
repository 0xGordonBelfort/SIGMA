import type { NextConfig } from "next";

// The hostnames OUR media actually lives on, derived from the same env the
// upload/egress paths stamp into the URLs they hand out (src/lib/s3.ts's
// NEXT_PUBLIC_S3_PUBLIC_URL, lib/streams/egress.ts's EGRESS_HLS_PUBLIC_BASE),
// so the image allowlist below can't drift from where the bytes are written.
//
// The upload bucket itself (AWS_S3_BUCKET + AWS_REGION, both REQUIRED by
// src/lib/s3.ts) is added as an EXACT virtual-hosted hostname too, so a build
// whose public-URL env points at a CDN still renders rows stamped with the
// raw bucket URL. Exact names only — never a wildcard.
const s3Bucket = process.env.AWS_S3_BUCKET?.trim();
const s3Region = process.env.AWS_REGION?.trim();
const mediaImageHosts = Array.from(
  new Set([
    ...[process.env.NEXT_PUBLIC_S3_PUBLIC_URL, process.env.EGRESS_HLS_PUBLIC_BASE].flatMap(
      (base) => {
        if (!base) return [];
        try {
          return [new URL(base).hostname];
        } catch {
          return []; // malformed base → contribute nothing rather than crash the build
        }
      }
    ),
    // Interim exact fallback: the production bucket existing rows point at.
    // An exact hostname is not an open proxy (unlike `*.amazonaws.com`), and
    // it keeps avatars rendering if the env above is missing on a build.
    "sigmastudios.s3.us-east-2.amazonaws.com",
    ...(s3Bucket
      ? [
          ...(s3Region ? [`${s3Bucket}.s3.${s3Region}.amazonaws.com`] : []),
          `${s3Bucket}.s3.amazonaws.com`,
        ]
      : []),
  ])
);

// Fail CLOSED: with no media env the allowlist is simply empty for our bucket
// (the old fallback was `*.amazonaws.com` — every bucket on the internet, an
// open image proxy billed to us). We WARN rather than throw, even on a
// production build, because this env can't be confirmed from the repo
// (Vercel env pulls are redacted) and a throw would block every deploy.
// Beware the cost of a miss: next/image THROWS on an unconfigured hostname
// (see the dexscreener note below), so S3 avatars would error, not degrade.
// Flip this to a throw once NEXT_PUBLIC_S3_PUBLIC_URL (or AWS_S3_BUCKET) is
// confirmed on every Vercel environment.
if (mediaImageHosts.length === 0) {
  console.warn(
    `[next.config] No media image host configured (NEXT_PUBLIC_S3_PUBLIC_URL / EGRESS_HLS_PUBLIC_BASE / AWS_S3_BUCKET all unset)` +
      (process.env.VERCEL_ENV === "production" ? " on a PRODUCTION build" : "") +
      ` — S3-hosted images will not load through next/image.`
  );
}

// ─── Security headers ────────────────────────────────────────────────────────
//
// Origin (scheme://host[:port]) of an env URL, or nothing. ORIGIN ONLY on
// purpose: RPC URLs carry API keys in their path/query (the Helius leak), and
// a response header is readable by anyone — the key must never reach it.
function envOrigins(...values: (string | undefined)[]): string[] {
  return values.flatMap((v) => {
    if (!v) return [];
    try {
      const u = new URL(v);
      const out = [u.origin];
      // A websocket endpoint and its https twin are the same server; connect
      // to either is plausible from one env (LiveKit, Supabase realtime).
      if (u.protocol === "wss:") out.push(`https://${u.host}`);
      if (u.protocol === "https:") out.push(`wss://${u.host}`);
      return out;
    } catch {
      return [];
    }
  });
}

const isDev = process.env.NODE_ENV === "development";
// Vercel's preview toolbar (vercel.live) is injected on Preview deployments
// only, so its origin is allowed there and nowhere else.
const isPreview = process.env.VERCEL_ENV === "preview";
const vercelLive = isPreview ? ["https://vercel.live"] : [];

// Where violations go: src/app/api/csp-report/route.ts (logs only, no DB).
// `report-uri` is the legacy form every browser still sends; `report-to`
// names the Reporting-Endpoints entry set in securityHeaders below.
const CSP_REPORT_PATH = "/api/csp-report";
const cspReporting = [`report-uri ${CSP_REPORT_PATH}`, "report-to csp"];

// Every third-party origin the BROWSER talks to, collected by grepping src/
// (server-only callers such as api.anthropic.com / api.x.com are left out).
// connect-src and the other fetch directives are still Report-Only: they
// only report, so a missed origin costs a console line, not a broken page.
// Tighten from the reports, then move them into enforcement. object-src,
// base-uri and frame-ancestors are already ENFORCED, in
// enforcedContentSecurityPolicy below.
const connectSrc = [
  "'self'",
  // "Use my X picture" on the profile step copies the picture from X's image host.
  "https://pbs.twimg.com",
  ...envOrigins(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_LIVEKIT_URL,
    process.env.NEXT_PUBLIC_REALTIME_SERVER_URL,
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL,
    process.env.NEXT_PUBLIC_SOLANA_WS_URL,
    process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL,
    process.env.NEXT_PUBLIC_SOLANA_MAINNET_WS_URL,
    process.env.NEXT_PUBLIC_DIAMONDS_DAS_RPC_URL,
    process.env.NEXT_PUBLIC_JITO_RELAY_URL,
    process.env.NEXT_PUBLIC_BLOXROUTE_RELAY_URL,
    process.env.NEXT_PUBLIC_S3_PUBLIC_URL,
    process.env.EGRESS_HLS_PUBLIC_BASE
  ),
  // Our own bucket: presigned PUT uploads go straight from the browser.
  ...mediaImageHosts.map((h) => `https://${h}`),
  // NO `*.supabase.co` wildcard (CSP audit 2026-11-22): it admitted ANY
  // Supabase project, an attacker's free one included. The exact
  // NEXT_PUBLIC_SUPABASE_URL origin (https + wss twins) comes from envOrigins
  // above and was confirmed in the served policy.
  // `*.livekit.cloud` STAYS for now: NEXT_PUBLIC_LIVEKIT_URL is in envOrigins
  // too, but its origin was not in the served policy when this was audited,
  // so dropping the wildcard could cut live rooms off once enforced. Drop it
  // when that env is confirmed on every environment.
  "https://*.livekit.cloud",
  "wss://*.livekit.cloud",
  // Solana public RPC fallbacks (solanaConfig) + Helius.
  "https://api.devnet.solana.com",
  "wss://api.devnet.solana.com",
  "https://api.testnet.solana.com",
  "wss://api.testnet.solana.com",
  "https://api.mainnet-beta.solana.com",
  "wss://api.mainnet-beta.solana.com",
  "https://*.helius-rpc.com",
  "wss://*.helius-rpc.com",
  // EVM RPCs (viem public clients).
  "https://rpc.mainnet.chain.robinhood.com",
  "https://rpc.testnet.chain.robinhood.com",
  "https://eth.drpc.org",
  "https://base.drpc.org",
  "https://bsc-rpc.publicnode.com",
  "https://rpc.hyperliquid.xyz",
  // Perps: the test network (info + its websocket) and mainnet's public
  // info endpoint and websocket, read-only: the strip's market figures, and
  // the chart, book and live price of a market the test network does not list
  // (hl/readNetwork.ts, hl/ws.ts). The market list itself is a same-origin
  // read (/api/perps/universe).
  "https://api.hyperliquid-testnet.xyz",
  "wss://api.hyperliquid-testnet.xyz/ws",
  "https://api.hyperliquid.xyz",
  "wss://api.hyperliquid.xyz/ws",
  // Perps deposits on the test network: the Arbitrum Sepolia public RPC and
  // Circle's sandbox API (iris), used only for the forwarding-fee quote
  // (hl/deposit.ts fetchForwardFee). Nothing polls attestations: the
  // forwarder on the destination chain relays the message. Test hosts only.
  "https://sepolia-rollup.arbitrum.io",
  "https://iris-api-sandbox.circle.com",
  // Privy auth + embedded wallets, and the WalletConnect relay Privy uses.
  "https://auth.privy.io",
  "https://*.privy.io",
  "https://*.rpc.privy.systems",
  "wss://relay.walletconnect.com",
  "wss://relay.walletconnect.org",
  "https://*.walletconnect.com",
  "https://*.walletconnect.org",
  "https://pulse.walletconnect.org",
  "https://api.web3modal.org",
  "wss://www.walletlink.org",
  // Market data / bridging / pricing.
  "https://api.dexscreener.com",
  "https://api.coingecko.com",
  "https://api.relay.link",
  "https://dln.debridge.finance",
  "https://stats-api.dln.trade",
  "https://hermes.pyth.network",
  "https://api-mainnet.magiceden.dev",
  ...vercelLive,
  // next dev: HMR socket + a local validator / realtime server.
  ...(isDev ? ["ws:", "http://localhost:*", "http://127.0.0.1:*"] : []),
];

const contentSecurityPolicy = [
  "default-src 'self'",
  // Next's bootstrap is inline (no nonce wiring yet) → 'unsafe-inline'.
  // 'unsafe-eval' ONLY in dev: React Refresh / webpack eval source maps need
  // it, a production bundle does not. Cloudflare Turnstile is Privy's captcha.
  ["script-src 'self' 'unsafe-inline'", ...(isDev ? ["'unsafe-eval'"] : []), "https://challenges.cloudflare.com", ...vercelLive].join(" "),
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  // <img> is everywhere with user- and market-supplied URLs (token logos,
  // avatars, IPFS gateways) — next/image is the allowlisted path; plain img
  // stays any-https so this header never has to chase every logo CDN.
  "img-src 'self' data: blob: https:",
  // hls.js plays through MediaSource blobs; clips come from our bucket/CDN.
  "media-src 'self' data: blob: https:",
  `connect-src ${Array.from(new Set(connectSrc)).join(" ")}`,
  // Privy's auth iframe, WalletConnect verify, Turnstile, the Moralis chart
  // embed in the stream trade view (TradeViewLayout), and our own /feed
  // screen-share iframe ('self').
  [
    "frame-src 'self' https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org https://challenges.cloudflare.com https://moralis.com",
    ...vercelLive,
  ].join(" "),
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  // Also governs the redirect after a form posts: the Stripe checkout form
  // posts to our route, which answers 303 to checkout.stripe.com.
  "form-action 'self' https://checkout.stripe.com",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
  // NOT staged: upgrade-insecure-requests. Browsers ignore it in a
  // Report-Only policy and print a console warning on every page; it moves
  // to the enforcing header in phase 2 (docs/max-ai/06-csp-audit-2026-11-22.md).
  ...cspReporting,
].join("; ");

// ENFORCED today, in its own header: only the directives that need no
// observation. Browsers apply every CSP header they get and the strictest
// wins, so this cannot loosen the Report-Only policy above, and the
// Report-Only one cannot weaken this. frame-ancestors 'self' says what
// X-Frame-Options SAMEORIGIN already enforces (the live room frames /feed).
const enforcedContentSecurityPolicy = [
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
  ...cspReporting,
].join("; ");

const securityHeaders = [
  // Two years, subdomains included. NO `preload`: submitting to the browser
  // preload list is effectively irreversible and is the founder's call.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // SAMEORIGIN, not DENY: the live room frames our own /feed (ContentSlot).
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  // Live rooms need camera + mic (getUserMedia) and screen share
  // (getDisplayMedia); nothing in src uses geolocation. Features not listed
  // (clipboard, web-share, fullscreen — all used) keep their browser defaults.
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(self), display-capture=(self), geolocation=()",
  },
  { key: "Content-Security-Policy", value: enforcedContentSecurityPolicy },
  { key: "Content-Security-Policy-Report-Only", value: contentSecurityPolicy },
  { key: "Reporting-Endpoints", value: `csp="${CSP_REPORT_PATH}"` },
];

const nextConfig: NextConfig = {
  // Per-server build directory.
  //
  // Two `next dev` instances started from THIS checkout (e.g. :3000 for the
  // app and :3050 for design review) both write `.next` by default. They race
  // on the same chunk manifest, and the loser serves a poisoned graph —
  // "TypeError: Cannot read properties of undefined (reading 'call')" out of
  // webpack-runtime, which surfaces as random route 500s (a heart tap that
  // silently reverts, a page that won't compile). Set NEXT_DIST_DIR per port
  // and each server gets its own build output.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Worktree dev servers symlink node_modules back into the main checkout;
  // Turbopack refuses symlinks that resolve outside its inferred root, so the
  // worktree launcher widens the root to the common parent via this env var.
  ...(process.env.NEXT_TURBOPACK_ROOT
    ? { turbopack: { root: process.env.NEXT_TURBOPACK_ROOT } }
    : {}),
  reactStrictMode: true,
  // No `X-Powered-By: Next.js` (CSP audit 2026-11-22): it names the stack
  // to anyone scanning for a framework CVE and serves nothing.
  poweredByHeader: false,
  // eslint.config.mjs is new (audit #32) and the measured baseline is not yet
  // clean; `next build` lints whenever a config exists, so without this every
  // Vercel build would fail. CI runs `npm run lint` non-blocking instead.
  eslint: { ignoreDuringBuilds: true },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      // Our own bucket ONLY — deliberately not `*.amazonaws.com`. That wildcard
      // matches every bucket on the internet, so any of them could be fetched,
      // resized and cached through /_next/image: an open image proxy that bills
      // us for a stranger's bandwidth and serves arbitrary third-party pictures
      // from our own domain. Keep this env-derived; do not widen it back.
      // Empty when no media env is set — fail closed (see the warning above).
      ...mediaImageHosts.map((hostname) => ({ protocol: "https" as const, hostname })),
      { protocol: "https", hostname: "*.supabase.co" },
      // Profile presets (src/components/onboarding/steps/presets.ts): stored as
      // absolute URLs on the real site, and only that path is allowed.
      { protocol: "https", hostname: "sigmadex.io", pathname: "/presets/**" },
      { protocol: "https", hostname: "*.livekit.cloud" },
      // DEV-ONLY: placeholder host for fake live-spaces preview cards
      // on /streams. Remove alongside the FAKE_LIVE_SPACES block in
      // src/app/(app)/streams/page.tsx.
      { protocol: "https", hostname: "picsum.photos" },
      // DEV-ONLY: curated human headshots for fake co-host PFPs in the
      // test live space. Remove alongside the FAKE_COHOSTS fixture in
      // src/app/(app)/streams/test-audio-space/TestAudioSpaceRoom.tsx.
      { protocol: "https", hostname: "i.pravatar.cc" },
      // DEV-ONLY: Unsplash thumbnails used by the FakeSigmaLaunch
      // mocks (`imageUrl` on each entry in fakeLaunches.ts) — they
      // surface as the cue-card backgrounds + the LaunchDetailModal
      // media area + the host-tile background when bridging into a
      // synthesized Live Studio room. Remove with the launch
      // fixture set when real per-token images are in place.
      { protocol: "https", hostname: "images.unsplash.com" },
      // Token logos on the Live Tokens board and in the trade ticket. These
      // are REAL market-data images (MarketToken.imageUrl), not a fixture —
      // every one of the 55 populated rows resolves to this single host, so
      // an exact hostname is enough and no wildcard is warranted.
      //
      // ⚠️ WITHOUT THIS THE TICKET CRASHES, it does not degrade: next/image
      // throws "Invalid src prop … hostname is not configured" and takes the
      // whole route down with a runtime error overlay. Found by clicking a
      // row after wiring the in-house trade flow — the board itself renders
      // these with a plain <img>, so nothing surfaced it until the ticket
      // (which uses next/image) opened.
      { protocol: "https", hostname: "cdn.dexscreener.com" },
      // A coin's own picture, where the feed above has none for its token
      // (lib/marketTokens/figures.ts, 2026-12-25). The same ticket draws it.
      { protocol: "https", hostname: "coin-images.coingecko.com", pathname: "/coins/images/**" },
    ],
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  experimental: {
    serverActions: { bodySizeLimit: "10mb" },
  },
  // Allow Solana wallet adapter packages to work in Next 15 SSR
  transpilePackages: [
    "@solana/wallet-adapter-base",
    "@solana/wallet-adapter-react",
    "@solana/wallet-adapter-react-ui",
    "@solana/wallet-adapter-phantom",
  ],
};

export default nextConfig;

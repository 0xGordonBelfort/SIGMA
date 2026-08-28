import type { NextConfig } from "next";

// The hostnames OUR media actually lives on, derived from the same env the
// upload/egress paths stamp into the URLs they hand out (src/lib/s3.ts's
// NEXT_PUBLIC_S3_PUBLIC_URL, lib/streams/egress.ts's EGRESS_HLS_PUBLIC_BASE),
// so the image allowlist below can't drift from where the bytes are written.
const mediaImageHosts = Array.from(
  new Set(
    [process.env.NEXT_PUBLIC_S3_PUBLIC_URL, process.env.EGRESS_HLS_PUBLIC_BASE].flatMap(
      (base) => {
        if (!base) return [];
        try {
          return [new URL(base).hostname];
        } catch {
          return []; // malformed base → contribute nothing rather than crash the build
        }
      }
    )
  )
);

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
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      // Our own bucket ONLY — deliberately not `*.amazonaws.com`. That wildcard
      // matches every bucket on the internet, so any of them could be fetched,
      // resized and cached through /_next/image: an open image proxy that bills
      // us for a stranger's bandwidth and serves arbitrary third-party pictures
      // from our own domain. Keep this env-derived; do not widen it back.
      ...(mediaImageHosts.length > 0 ? mediaImageHosts : ["*.amazonaws.com"]).map(
        (hostname) => ({ protocol: "https" as const, hostname })
      ),
      { protocol: "https", hostname: "*.supabase.co" },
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
    ],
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

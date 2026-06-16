import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      { protocol: "https", hostname: "*.amazonaws.com" },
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

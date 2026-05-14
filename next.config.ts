import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: {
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

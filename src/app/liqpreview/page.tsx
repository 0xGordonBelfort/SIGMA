// TEMPORARY screenshot harness — renders the Liquidity Pools table with mock
// data, outside the auth-gated (app) layout, so it can be captured without
// logging in. DELETE after the screenshot.
"use client";

import { LiquiditySection } from "@/components/launchpad/LiquiditySection";

export default function LiqPreviewPage() {
  return (
    <div className="liquidity-theme min-h-screen bg-ink-950 px-6 py-4 text-white">
      <div className="flex h-[calc(100vh-2rem)] flex-col">
        <LiquiditySection onClose={() => {}} />
      </div>
    </div>
  );
}

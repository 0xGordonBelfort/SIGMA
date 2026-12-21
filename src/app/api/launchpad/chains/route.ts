import { NextResponse } from "next/server";

import { evmLaunchpadUnavailableReason, launchpadAddress } from "@/lib/evm/launchpadConfig";
import { CURVE_CAPABILITY_COPY, readCurveCapabilities } from "@/lib/evm/curveCapabilities";
import { creatorFeeLabelFor, platformFeeLabelFor, tradeFeeLabelFor } from "@/lib/launchpad/fees";

/**
 * GET /api/launchpad/chains — which chains a TOKEN launch can be created on,
 * and what each one actually charges.
 *
 * The NFT side learned this the hard way: a picker that hardcodes its options
 * offers chains the server will refuse, and a single module-level fee label
 * describes only one chain. This route returns availability AND the per-chain
 * fee copy together, so the create screen cannot show Solana's 0.50% creator
 * share above a Robinhood button.
 *
 * Availability is decided server-side because it depends on deployment
 * configuration. The client gets verdicts and reasons, never the config.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const evmReason = evmLaunchpadUnavailableReason();
  // What the deployed curve can do RIGHT NOW (src/lib/evm/curveCapabilities.ts):
  // a holders share needs its Gold factory, Big Red its Big Red factory, and a
  // paused curve creates nothing. Read from the chain per request so the form
  // disables the Holders slider / Big Red card with a reason before the
  // creator fills anything in; null when the chain could not be read — the
  // hook re-reads before signing and refuses on its own, so a null here never
  // lets a doomed transaction through, it only loses the early warning.
  const launchpad = launchpadAddress();
  let capabilities: { paused: boolean; gold: boolean; bigRed: boolean } | null = null;
  if (launchpad) {
    try {
      const c = await readCurveCapabilities(launchpad);
      capabilities = { paused: c.paused, gold: c.gold, bigRed: c.bigRed };
    } catch {
      capabilities = null;
    }
  }
  const robinhoodReason = evmReason ?? (capabilities?.paused ? CURVE_CAPABILITY_COPY.paused : null);
  return NextResponse.json(
    {
      chains: [
        // Robinhood Chain (EVM) first, Solana second (founder, 2026-12-20).
        {
          chain: "robinhood" as const,
          label: "Robinhood",
          available: robinhoodReason === null,
          reason: robinhoodReason,
          capabilities,
          fees: {
            total: tradeFeeLabelFor("robinhood"),
            creator: creatorFeeLabelFor("robinhood"),
            platform: platformFeeLabelFor("robinhood"),
          },
        },
        {
          chain: "solana" as const,
          label: "Solana",
          available: true,
          reason: null,
          fees: {
            total: tradeFeeLabelFor("solana"),
            creator: creatorFeeLabelFor("solana"),
            platform: platformFeeLabelFor("solana"),
          },
        },
      ],
    },
    { headers: { "cache-control": "no-store" } }
  );
}

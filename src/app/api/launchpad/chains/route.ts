import { NextResponse } from "next/server";

import { evmLaunchpadUnavailableReason } from "@/lib/evm/launchpadConfig";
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
  return NextResponse.json(
    {
      chains: [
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
        {
          chain: "robinhood" as const,
          label: "Robinhood",
          available: evmReason === null,
          reason: evmReason,
          fees: {
            total: tradeFeeLabelFor("robinhood"),
            creator: creatorFeeLabelFor("robinhood"),
            platform: platformFeeLabelFor("robinhood"),
          },
        },
      ],
    },
    { headers: { "cache-control": "no-store" } }
  );
}

import { NextResponse } from "next/server";

import { adapterReadiness } from "@/lib/mint/adapter";

/**
 * GET /api/mint/chains — which chains the create flow may actually offer.
 *
 * ── WHY THIS ROUTE EXISTS ──
 * `adapterReadiness()` was written for exactly this and then had no consumer.
 * Meanwhile CreateCollectionModal hardcoded its own list of three chains, so
 * every chained create was steered into a guaranteed `CHAIN_NOT_READY` 409 —
 * while POST /api/collections carried a comment claiming the create flow read
 * readiness. The picker now asks the same function the route enforces, so the
 * two cannot disagree.
 *
 * Readiness is computed SERVER-SIDE on purpose. It depends on operator
 * configuration — RPC URLs, deployer keys, provisioned trees — none of which is
 * safe or correct to evaluate in a browser. The client gets verdicts and
 * reasons, never the configuration behind them.
 *
 * `deploy` is the gate the create flow cares about: a chain whose contract
 * cannot be deployed must not be selectable. `read` and `mint` are returned so
 * an operator surface can tell "nothing works here" apart from "reads work,
 * deploying is an operator step" — a distinction the previous single boolean
 * destroyed.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const chains = adapterReadiness();
  return NextResponse.json(
    {
      chains,
      // True when at least one chain can actually be deployed to.
      //
      // ⚠️ NOTHING READS THIS. The comment here used to say "the modal uses
      // this to decide whether to show the picker at all" — it does not, and
      // never has: `anyDeployable` appears exactly once in the repo, on this
      // line. CreateCollectionModal always renders the picker and explains each
      // unavailable chain in the list beside it, which is the better behaviour
      // and the one that ships.
      //
      // Kept, not deleted: it is part of a public JSON response, and removing a
      // field is a breaking change to any client that does read it. Described
      // honestly instead, so the next reader does not go looking for a consumer
      // that was never written.
      anyDeployable: chains.some((c) => c.capabilities.deploy),
    },
    { headers: { "cache-control": "no-store" } }
  );
}

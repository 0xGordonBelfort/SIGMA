// /api/launchpad/degen/webhook — inbound webhook for the Degen Mode
// agent.
//
// Degen Mode is "Coming soon" in the UI (the cue card is disabled), but
// per spec we stand up the webhook scaffolding now so we can connect
// our own agent later without re-plumbing. This endpoint is the single
// ingress the agent will call to report activity / request actions for
// a Degen launch.
//
// Right now it ONLY: verifies a shared secret, validates the event
// envelope, and acknowledges. It performs NO on-chain action and moves
// NO funds — the per-event handling is a clearly-marked seam below.
//
// Auth: the caller must send `x-degen-signature: <DEGEN_WEBHOOK_SECRET>`
// (or `Authorization: Bearer <DEGEN_WEBHOOK_SECRET>`). If the env var is
// unset we reject all calls (fail closed) so a misconfigured deploy
// can't accept unauthenticated events.

import { NextResponse } from "next/server";

/** Event envelope the agent posts. `event` is an open string for now —
 *  the concrete set (e.g. "agent.connected", "trade.executed",
 *  "window.elapsed") gets pinned down when we wire the real agent. */
interface DegenWebhookEvent {
  mint: string;
  event: string;
  data?: unknown;
}

const MINT_BASE58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isAuthorized(req: Request): boolean {
  const secret = process.env.DEGEN_WEBHOOK_SECRET;
  if (!secret) return false; // fail closed when unconfigured
  const sig = req.headers.get("x-degen-signature");
  if (sig && sig === secret) return true;
  const auth = (req.headers.get("authorization") ?? "").trim();
  return auth.toLowerCase() === `bearer ${secret.toLowerCase()}`;
}

export async function POST(req: Request) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: DegenWebhookEvent;
  try {
    body = (await req.json()) as DegenWebhookEvent;
  } catch {
    return NextResponse.json(
      { error: "BAD_JSON", message: "Body must be JSON." },
      { status: 400 }
    );
  }

  if (!body.mint || !MINT_BASE58_REGEX.test(body.mint)) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "mint must be a base58 Solana address." },
      { status: 400 }
    );
  }
  if (!body.event || typeof body.event !== "string") {
    return NextResponse.json(
      { error: "BAD_EVENT", message: "event must be a non-empty string." },
      { status: 400 }
    );
  }

  // TODO: Connect the Degen Mode agent here.
  //   Dispatch on body.event for the mint — e.g. record an agent
  //   heartbeat, persist a reported trade, or advance the Degen
  //   lifecycle. No on-chain action / fund movement until the agent +
  //   custody model are finalized. For now we just acknowledge.
  console.info("[degen/webhook] event received:", body.event, body.mint);

  return NextResponse.json({ received: true });
}

// Lightweight health check so we can confirm the endpoint + secret are
// wired without sending a full event. Returns whether the secret is set
// (never the secret itself).
export async function GET() {
  return NextResponse.json({
    ok: true,
    configured: !!process.env.DEGEN_WEBHOOK_SECRET,
  });
}

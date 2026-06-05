// /api/launchpad/agent/action — fund-moving Tokenized Agent controls.
// CREATOR-ONLY (re-checked server-side).
//
// ⚠️ NON-EXECUTING SEAM: these actions (manual buyback, withdraw) move no
// funds and touch no chain. They return {executed:false} with a note,
// because spending the agent deposit balance needs a custody key
// (deliberately not held in this repo) + an on-chain spend/burn path the
// deployed program doesn't expose. See src/lib/launchpad/agent.ts. The
// route exists so the dashboard's controls have a real, ownership-checked
// endpoint to call — the boundary is enforced and the intent is logged,
// without any silent fund movement.
//
//   POST { mint, action: "buyback" | "withdraw", toAddress? }
//     200 → { result: AgentSeamResult }
//     400 → bad input
//     401 → not signed in
//     403 → not the creator
//     404 → unknown mint / no agent

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { agentControlSeams, isAgentCreator } from "@/lib/launchpad/agent";

interface ActionBody {
  mint?: string;
  action?: "buyback" | "withdraw";
  toAddress?: string;
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: ActionBody;
  try {
    body = (await req.json()) as ActionBody;
  } catch {
    return NextResponse.json({ error: "BAD_JSON" }, { status: 400 });
  }
  if (!body.mint || (body.action !== "buyback" && body.action !== "withdraw")) {
    return NextResponse.json(
      { error: "BAD_REQUEST", message: "Pass mint + action (buyback|withdraw)" },
      { status: 400 }
    );
  }

  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint: body.mint },
  });
  if (!launch || !launch.tokenizedAgent) {
    return NextResponse.json({ error: "NO_AGENT" }, { status: 404 });
  }
  if (!isAgentCreator(launch, user)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  if (body.action === "withdraw") {
    const to = body.toAddress?.trim() || launch.creatorAddress || "creator";
    const result = agentControlSeams.withdraw(launch, to);
    console.warn(`[launchpad/agent/action] withdraw seam: ${result.note}`);
    return NextResponse.json({ result });
  }

  const result = agentControlSeams.triggerBuyback(launch);
  console.warn(`[launchpad/agent/action] buyback seam: ${result.note}`);
  return NextResponse.json({ result });
}

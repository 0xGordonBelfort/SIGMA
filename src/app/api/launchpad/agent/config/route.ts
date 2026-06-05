// /api/launchpad/agent/config — update a Tokenized Agent's CONTROL STATE.
// CREATOR-ONLY (re-checked server-side). Handles only the safe, persisted
// controls: pause/resume and buyback%. Fund-moving actions (withdraw,
// manual buyback) live in ../action and are non-executing seams.
//
//   PATCH { mint, paused?, buybackPct? }
//     200 → { agent: AgentDashboard }
//     400 → bad input
//     401 → not signed in
//     403 → not the creator
//     404 → unknown mint / no agent

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import {
  clampBuybackPct,
  isAgentCreator,
  serializeAgentDashboard,
} from "@/lib/launchpad/agent";

interface ConfigBody {
  mint?: string;
  paused?: boolean;
  buybackPct?: number;
}

export async function PATCH(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: ConfigBody;
  try {
    body = (await req.json()) as ConfigBody;
  } catch {
    return NextResponse.json({ error: "BAD_JSON" }, { status: 400 });
  }
  if (!body.mint) {
    return NextResponse.json({ error: "BAD_MINT" }, { status: 400 });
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

  const data: { agentPaused?: boolean; agentBuybackPct?: number } = {};
  if (typeof body.paused === "boolean") data.agentPaused = body.paused;
  if (body.buybackPct !== undefined) {
    const pct = clampBuybackPct(body.buybackPct);
    if (pct === null) {
      return NextResponse.json(
        { error: "BAD_BUYBACK_PCT", message: "buybackPct must be 0..100" },
        { status: 400 }
      );
    }
    data.agentBuybackPct = pct;
  }
  if (Object.keys(data).length === 0) {
    return NextResponse.json(
      { error: "NO_CHANGES", message: "Pass paused and/or buybackPct" },
      { status: 400 }
    );
  }

  const updated = await prisma.tokenLaunch.update({
    where: { mint: body.mint },
    data,
  });

  return NextResponse.json({ agent: serializeAgentDashboard(updated) });
}

// /api/launchpad/agent/dashboard — read the Tokenized Agent dashboard for
// a launch. CREATOR-ONLY: the agent feature is private to the token's
// creator, so we re-check ownership server-side (the frontend hiding the
// Agent bubble is convenience, not the security boundary).
//
//   GET ?mint=<base58>
//     200 → { agent: AgentDashboard }
//     401 → not signed in
//     403 → signed in but not the creator
//     404 → unknown mint, or the launch has no agent (tokenizedAgent off)

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { isAgentCreator, serializeAgentDashboard } from "@/lib/launchpad/agent";

export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const mint = new URL(req.url).searchParams.get("mint");
  if (!mint) {
    return NextResponse.json(
      { error: "BAD_MINT", message: "Pass ?mint=<base58>" },
      { status: 400 }
    );
  }

  const launch = await prisma.tokenLaunch.findUnique({ where: { mint } });
  if (!launch || !launch.tokenizedAgent) {
    return NextResponse.json({ error: "NO_AGENT" }, { status: 404 });
  }
  if (!isAgentCreator(launch, user)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  return NextResponse.json({ agent: serializeAgentDashboard(launch) });
}

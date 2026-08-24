import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveToken } from "@/lib/tokens/resolveToken";
import { SIGMA_CHAINS, type SigmaChain } from "@/lib/wallets/chains";

// GET /api/tokens/resolve?address=…&chain=base
//
// Answers "what chain is this token on, and what do I need to trade it" so no
// UI has to work it out. See src/lib/tokens/resolveToken.ts for why an 0x
// address cannot be attributed to a chain by looking at it.
//
// Authenticated because it spends RPC on the caller's behalf, not because the
// answer is private — token metadata is public on every chain involved.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED", detail: "You need to be signed in." }, { status: 401 });
  }

  const url = new URL(req.url);
  const address = url.searchParams.get("address") ?? "";
  const rawChain = url.searchParams.get("chain");
  if (rawChain && !SIGMA_CHAINS.includes(rawChain as SigmaChain)) {
    return NextResponse.json(
      { error: "UNKNOWN_CHAIN", detail: `Not a chain this app supports: ${rawChain}.` },
      { status: 400 }
    );
  }

  const res = await resolveToken({
    address,
    chain: (rawChain as SigmaChain | null) ?? undefined,
  });

  if (!res.ok) {
    // AMBIGUOUS_CHAIN is a question for the caller, not a failure — 300 says
    // "choose one of these" and carries the candidates to choose from.
    const status =
      res.reason === "AMBIGUOUS_CHAIN" ? 300
        : res.reason === "UNREADABLE" ? 503
          : 400;
    return NextResponse.json(
      { error: res.reason, detail: res.detail, candidates: res.candidates },
      { status }
    );
  }
  return NextResponse.json(res.token);
}

import { NextResponse } from "next/server";
import { Connection } from "@solana/web3.js";
import { getCurrentUser } from "@/lib/auth";
import { readHolding, type HeldAnswer } from "@/lib/execution/solana/holding";
import { marketOf } from "@/lib/execution/solana/outsideCoin";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { isSpotEquityMint } from "@/lib/stocks/spotEquities";
import { sharesPerToken } from "@/lib/stocks/stockShares";
import { resolveWallet } from "@/lib/wallets/resolve";

// GET /api/positions/held?token=<mint>: what the signed-in user has of one coin
// on Solana, on the network their dollars are on. A token page asks it for a
// stock, and for a coin it takes to be from outside: a board can miss that a coin
// was launched here, so whose market it is comes with the answer. Reads only.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!MINT.test(token)) return NextResponse.json({ error: "BAD_TOKEN" }, { status: 400 });

  const wallet = await resolveWallet(user.id, "solana");
  const connection = new Connection(mainnetRpcUrl(), { commitment: "confirmed", disableRetryOnRateLimit: true });
  const isStock = isSpotEquityMint(token);
  try {
    const [held, market, shares] = await Promise.all([
      wallet ? readHolding(connection, token, wallet.address) : null,
      // What is held can be told without it. An order asks for itself.
      isStock
        ? null
        : marketOf(token, connection).catch((e: unknown) => {
            console.warn(`[positions/held] nobody could say whose market ${token} is:`, e);
            return null;
          }),
      isStock ? sharesPerToken("solana") : null,
    ]);
    const answer: HeldAnswer = {
      token,
      decimals: held?.decimals ?? 0,
      raw: (held?.raw ?? 0n).toString(),
      sellable: (held?.sellable ?? 0n).toString(),
      perToken: shares ? shares(token) : 1,
      market,
    };
    return NextResponse.json(answer);
  } catch (e) {
    // Not a zero: nobody knows.
    console.warn(`[positions/held] ${token} could not be read:`, e);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}

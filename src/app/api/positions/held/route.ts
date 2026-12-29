import { NextResponse } from "next/server";
import { Connection } from "@solana/web3.js";
import { getCurrentUser } from "@/lib/auth";
import { readHolding } from "@/lib/execution/solana/holding";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { resolveWallet } from "@/lib/wallets/resolve";

// GET /api/positions/held?token=<mint>: what the signed-in user has of one coin
// on Solana, on the network their dollars are on. A token page asks it for a
// stock, and for a coin Sigma has no market for. Reads only.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const token = new URL(req.url).searchParams.get("token") ?? "";
  if (!MINT.test(token)) return NextResponse.json({ error: "BAD_TOKEN" }, { status: 400 });

  const wallet = await resolveWallet(user.id, "solana");
  try {
    const held = wallet
      ? await readHolding(
          new Connection(mainnetRpcUrl(), { commitment: "confirmed", disableRetryOnRateLimit: true }),
          token,
          wallet.address
        )
      : null;
    return NextResponse.json({
      token,
      decimals: held?.decimals ?? 0,
      raw: (held?.raw ?? 0n).toString(),
      sellable: (held?.sellable ?? 0n).toString(),
    });
  } catch (e) {
    // Not a zero: nobody knows.
    console.warn(`[positions/held] ${token} could not be read:`, e);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}

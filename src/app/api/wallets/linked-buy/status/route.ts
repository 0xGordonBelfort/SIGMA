import { NextResponse } from "next/server";
import bs58 from "bs58";
import { Connection } from "@solana/web3.js";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";

// GET /api/wallets/linked-buy/status?sig=…&lvbh=… — has a linked wallet's
// stock buy landed?
//
// A same-chain stock swap is ONE transaction: landed without an error means
// the stock arrived (the build simulated it against the wallet and floored
// the delivery), an error means it reverted (only the network fee is spent),
// and a blockhash that died with no trace of the signature means it never
// landed at all. Read from mainnet, where /submit broadcast it.
//
//   phase "filled"  — confirmed without an error.        terminal
//   phase "failed"  — landed with an error.              terminal
//   phase "expired" — its blockhash died; never landed.  terminal
//   phase "pending" — none of those yet.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isSignature(s: string | null): s is string {
  if (!s || s.length < 64 || s.length > 90) return false;
  try {
    return bs58.decode(s).length === 64;
  } catch {
    return false;
  }
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }
  const rl = rateLimit(`linked-buy:status:${user.id}`, { max: 120, windowMs: 60_000 });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  const params = new URL(req.url).searchParams;
  const sig = params.get("sig");
  if (!isSignature(sig)) {
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 400 });
  }
  const lvbhRaw = params.get("lvbh");
  const lastValidBlockHeight = lvbhRaw && /^[0-9]{1,15}$/.test(lvbhRaw) ? Number(lvbhRaw) : null;

  const reply = (phase: "filled" | "failed" | "expired" | "pending") =>
    NextResponse.json({ phase, terminal: phase !== "pending" }, { headers: { "cache-control": "no-store" } });

  const connection = new Connection(mainnetRpcUrl(), "confirmed");
  try {
    const st = (await connection.getSignatureStatuses([sig])).value[0];
    if (st?.err) return reply("failed");
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
      return reply("filled");
    }
    if (!st && lastValidBlockHeight !== null) {
      const height = await connection.getBlockHeight("confirmed");
      if (height > lastValidBlockHeight) {
        // Past its blockhash: it can no longer land. Search history once, in
        // case it landed and aged out of the recent-status cache.
        const again = (await connection.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
        if (!again) return reply("expired");
        return reply(again.err ? "failed" : "filled");
      }
    }
    return reply("pending");
  } catch (e) {
    console.warn("[linked-buy] status read failed", e);
    // Could not ask: not an answer, and never a failure.
    return reply("pending");
  }
}

// GET /api/market-tokens/trades?chain=&address=
//
// The last trades of one token that did not launch on Sigma, or of a registry
// stock: the phone token page's Activity tab (founder, 2026-12-24). A launch
// has its own tape, GET /api/launchpad/[mint]/trades. lib/marketTokens/
// tokenFeed.ts has where these come from; they are the pool the chart draws.
//
//   { trades: [{ id, side, wallet, usd, priceUsd, at, handle, name, avatarUrl }] }
//
// `handle` is the Sigma member behind the wallet, when one has it on record;
// a wallet nobody here has stays a wallet. `reason` says why a list is empty
// (as the chart route's does); a feed that did not answer is 503.
//
// Signed-in members only: a cold read spends vendor quota.

import { NextResponse } from "next/server";
import { getAddress } from "viem";
import { getCurrentUser } from "@/lib/auth";
import { resolveWalletIdentities } from "@/lib/launchpad/resolveWallets";
import { cgConfig } from "@/lib/marketTokens/coingecko7d";
import { CHAINS, type Chain } from "@/lib/marketTokens/dexscreener";
import { GT_NETWORK, isTokenAddress } from "@/lib/marketTokens/priceHistory";
import { parseTrades } from "@/lib/marketTokens/tokenFeed";
import { feedGet, poolOf } from "@/lib/marketTokens/tokenPool";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 20;

const SHOWN = 60;
const TTL_S = 20;
const PRIVATE = { "cache-control": "private, max-age=10" };

type Who = { handle: string; name: string | null; avatarUrl: string | null };

/** The members behind these wallets, by wallet as given. */
async function membersOf(chain: Chain, wallets: string[]): Promise<Map<string, Who>> {
  const out = new Map<string, Who>();
  if (wallets.length === 0) return out;
  if (chain === "solana") {
    for (const [wallet, w] of await resolveWalletIdentities(wallets)) {
      out.set(wallet, { handle: w.handle, name: w.displayName, avatarUrl: w.avatarUrl });
    }
    return out;
  }
  const forms = wallets.flatMap((w) => {
    try {
      return [w.toLowerCase(), getAddress(w)];
    } catch {
      return [];
    }
  });
  const rows = await prisma.wallet.findMany({
    where: { chainType: "EVM", address: { in: [...new Set(forms)] } },
    select: { address: true, user: { select: { username: true, displayName: true, avatarUrl: true } } },
  });
  const by = new Map(rows.map((r) => [r.address.toLowerCase(), r.user]));
  for (const w of wallets) {
    const u = by.get(w.toLowerCase());
    if (u) out.set(w, { handle: u.username, name: u.displayName, avatarUrl: u.avatarUrl });
  }
  return out;
}

export async function GET(req: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const chain = q.get("chain") ?? "";
  const address = (q.get("address") ?? "").trim();
  if (!(CHAINS as readonly string[]).includes(chain) || !isTokenAddress(chain, address)) {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  }
  const empty = (reason: string) => NextResponse.json({ trades: [], reason }, { headers: PRIVATE });
  try {
    const pool = await poolOf(chain as Chain, address);
    if (!pool) return empty("unknown-token");
    if (!pool.pool) return empty("no-pool");
    if (!cgConfig()) return empty("no-key");
    const { status, json } = await feedGet(
      `/networks/${GT_NETWORK[chain as Chain]}/pools/${encodeURIComponent(pool.pool)}/trades?token=${encodeURIComponent(pool.token)}`,
      TTL_S
    );
    if (status === 404) return empty("no-history");
    if (!json) return NextResponse.json({ error: "UPSTREAM", status }, { status: 503 });
    const rows = parseTrades(json, pool.token, pool.per).slice(0, SHOWN);
    const who = await membersOf(chain as Chain, [...new Set(rows.map((r) => r.wallet))]).catch(() => new Map<string, Who>());
    return NextResponse.json(
      { trades: rows.map((r) => ({ ...r, handle: null, name: null, avatarUrl: null, ...who.get(r.wallet) })) },
      { headers: PRIVATE }
    );
  } catch {
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}

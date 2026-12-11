import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { userBalances } from "@/lib/ledger/accounts";
import { readOnChainCustody } from "@/lib/ledger/custodyReader";
import { assetFor } from "@/lib/ledger/assets";
import { CHAINS, MONEY_CHAINS, caip2For, type SigmaChain } from "@/lib/wallets/chains";
import { LEDGER_WALLET_WHERE } from "@/lib/wallets/custody";

// GET /api/ledger/custody — WHERE the caller's USD balance actually sits.
//
// ══════════════════════════════════════════════════════════════════════════
//  A UNIFIED BALANCE STILL HAS A LOCATION, AND THE EXIT CARES.
// ══════════════════════════════════════════════════════════════════════════
// /api/ledger/balance answers "how much do I have" — one number, deliberately
// chain-free, because that is the product. This answers "where is it", which
// only the WITHDRAWAL needs: a withdrawal spends the stablecoin on ONE chain,
// and there is no automatic rebalancing, so $10 of balance with $7 on Solana
// cannot be taken out through Solana in one go.
//
// Without this the chain picker would be a guess: the user would choose a
// chain, get refused, and try another. With it the picker can show what is
// actually available on each and disable the empty ones.
//
// ── THE ASSET IS NOT "USDC" EVERYWHERE ──
// Robinhood Chain has no USDC contract; bridged USDC arrives as USDG (Paxos).
// BNB's USDC is Binance-Peg at EIGHTEEN decimals, not Circle's six. Both are
// returned per chain so the UI never hardcodes a symbol or a scale.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }

  const [balances, wallets] = await Promise.all([
    userBalances(user.id),
    // LEDGER_WALLET_WHERE: this list feeds the withdraw picker, and a linked
    // wallet's own balance is not withdrawable through Sigma. See
    // src/lib/wallets/custody.ts.
    prisma.wallet.findMany({
      where: { ...LEDGER_WALLET_WHERE, userId: user.id },
      select: { caip2: true, address: true },
    }),
  ]);

  // Read every chain CONCURRENTLY. Serially this is four RPC round-trips on a
  // modal open, which is exactly the sluggishness that made the withdraw modal
  // feel broken before.
  // ⚠️ MONEY_CHAINS, NOT SIGMA_CHAINS — this list IS the withdraw picker.
  // Enumerating the whole registry here means adding any chain instantly
  // offers a withdrawal on it, with no second edit and no review step. A
  // chain whose deposit watcher and paymaster are not proven end-to-end
  // must not appear; see ChainMeta.moneyEnabled.
  const chains = await Promise.all(
    (MONEY_CHAINS as readonly SigmaChain[]).map(async (chain) => {
      const asset = assetFor(chain);
      const addresses = wallets
        .filter((w) => w.caip2 === caip2For(chain))
        .map((w) => w.address);

      let availableMicroUsd: string | null = null;
      let error: string | null = null;
      if (addresses.length === 0) {
        // No wallet on this chain is a real, reportable state — distinct from
        // "we could not read it". The UI should say "no wallet yet", not "$0".
        error = "NO_WALLET";
      } else {
        try {
          availableMicroUsd = (
            await readOnChainCustody(chain, addresses)
          ).toString();
        } catch (e) {
          // NEVER report an unreadable chain as zero. A user seeing $0 for a
          // chain that actually holds their money would reasonably conclude it
          // was lost.
          error = `UNREADABLE: ${String(e).slice(0, 80)}`;
        }
      }

      return {
        chain,
        label: CHAINS[chain].label,
        caip2: caip2For(chain),
        assetSymbol: asset.symbol,
        assetDecimals: asset.decimals,
        /** False for Binance-Peg and USDG — worth surfacing, they carry their
         *  own depeg risk and are not redeemable 1:1 with the issuer. */
        canonical: asset.canonical,
        walletCount: addresses.length,
        availableMicroUsd,
        error,
      };
    })
  );

  return NextResponse.json({
    /** The unified figure. The per-chain sums can exceed it — value that left
     *  the ledger but is still sitting in a deposit wallet shows up on chain
     *  and not here. */
    availableMicroUsd: balances.available.toString(),
    lockedMicroUsd: balances.locked.toString(),
    chains,
  });
}

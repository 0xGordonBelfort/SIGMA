import "server-only";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SOLANA_MAINNET_CAIP2 } from "@/lib/wallets/chains";

// Who is a Portfolio figure ABOUT?
//
// ══════════════════════════════════════════════════════════════════════════
//  THE HEADLINE WAS SUMMING TWO DIFFERENT SUBJECTS.
// ══════════════════════════════════════════════════════════════════════════
// The Portfolio total adds four on-chain legs (holdings, LP, activity,
// collectibles) to the USD ledger and cross-chain positions. Those two halves
// disagreed about whose money they were describing:
//
//   • the four legs took `?owner=<address>` straight off the query string,
//     with NO session check at all — so the answer was about whichever wallet
//     Privy happened to have connected, and the endpoint would just as happily
//     answer about a stranger's address;
//   • the ledger and /api/positions are session-scoped, covering every wallet
//     on the ACCOUNT.
//
// A user with more than one wallet on a chain therefore got a total whose parts
// described different people. That is not hypothetical here: an account on this
// branch has two Solana wallets today. The second is empty, so no money is
// currently hidden — but if Privy connects that one, the on-chain legs report
// $0 of holdings beside a real ledger balance, and nothing explains the gap.
//
// Resolving the subject from the SESSION makes both halves agree, and makes the
// answer independent of which wallet happens to be connected right now.

export type OwnerResolution =
  | {
      ok: true;
      owners: string[];
      /** The signed-in account — for legs that read OTHER chains' wallets
       *  (the Base stock leg of /api/portfolio/holdings). */
      userId: string;
    }
  | { ok: false; status: 401 | 403; error: string };

/**
 * Every Solana address on the signed-in user's account.
 *
 * A supplied `?owner=` does NOT narrow the result — see below — but an address
 * the user does not own is refused rather than answered.
 */
export async function resolvePortfolioOwners(
  req: Request
): Promise<OwnerResolution> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, status: 401, error: "UNAUTHENTICATED" };

  const wallets = await prisma.wallet.findMany({
    where: { userId: user.id, caip2: SOLANA_MAINNET_CAIP2 },
    select: { address: true, isPrimary: true },
    orderBy: { isPrimary: "desc" },
  });
  const owned = wallets.map((w) => w.address);

  // ── `owner` NARROWS NOTHING ──
  // Filtering to the requested address would rebuild the exact bug this
  // function exists to remove: the total's on-chain legs must describe the
  // whole ACCOUNT, because the ledger half of that same total does.
  //
  // It is still validated rather than ignored. An address the user does not own
  // is refused outright — answering it with their own figures would be a
  // confidently wrong reply to a question nobody asked.
  //
  // ── CHECKED EVEN FOR AN ACCOUNT WITH NO SOLANA WALLET ──
  // Such an account owns no Solana address, so any `owner` it sends is not its
  // own. This check used to come after a no-wallet early return, which was
  // harmless while every leg read only `owners` (none, so an empty answer).
  // The holdings route's Base stock leg reads the account's EVM wallets by
  // `userId`, though, so the docking station's creator audit
  // (`?owner=<creator wallet>`) would have listed the VIEWER's stock tokens as
  // the creator's holdings.
  const requested = new URL(req.url).searchParams.get("owner");
  if (requested && !owned.includes(requested)) {
    return { ok: false, status: 403, error: "OWNER_NOT_YOURS" };
  }
  return { ok: true, owners: owned, userId: user.id };
}

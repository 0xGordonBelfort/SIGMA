// Founder analytics for the discount-code program: program-wide totals, the
// leaderboard of codes by redemption, and per-code stats. Reads the
// DiscountRedemption ledger — the counter on the code itself is bumped
// optimistically at checkout INIT and so cannot answer who / when / how much.
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import {
  fillDiscountStats,
  getDiscountLedgerTotals,
  getDiscountStats,
  isDiscountSchemaMissing,
  listDiscountCodes,
} from "@/lib/discounts";

const TOP_CODE_LIMIT = 10;

export async function GET() {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  try {
    const { provisioned: columnsProvisioned, codes } = await listDiscountCodes();
    const ids = codes.map((c) => c.id);
    const [statsMap, ledger] = await Promise.all([
      getDiscountStats(ids),
      getDiscountLedgerTotals(),
    ]);
    const stats = fillDiscountStats(ids, statsMap);

    // Leaderboard by redemptions, then by dollars given away so two codes on
    // the same count don't order arbitrarily.
    const topCodes = codes
      .map((c) => ({
        id: c.id,
        code: c.code,
        label: c.label,
        kind: c.kind,
        redemptions: stats[c.id].redemptions,
        totalDiscountCents: stats[c.id].totalDiscountCents,
      }))
      .filter((c) => c.redemptions > 0)
      .sort(
        (a, b) =>
          b.redemptions - a.redemptions ||
          b.totalDiscountCents - a.totalDiscountCents
      )
      .slice(0, TOP_CODE_LIMIT);

    return NextResponse.json({
      // false = the DiscountRedemption ledger isn't migrated yet, so every
      // redemption/dollar figure below is a structural zero, not a real one.
      provisioned: ledger !== null,
      // false = the kind/amountOffCents/label/maxPerUser columns aren't live.
      columnsProvisioned,
      totals: {
        codes: codes.length,
        activeCodes: codes.filter((c) => c.active).length,
        redemptions: ledger?.redemptions ?? 0,
        totalDiscountCents: ledger?.totalDiscountCents ?? 0,
        byChannel: ledger?.byChannel ?? { stripe: 0, usdc: 0 },
        lastRedeemedAt: ledger?.lastRedeemedAt ?? null,
      },
      topCodes,
      codes,
      stats,
    });
  } catch (err) {
    // The lib already degrades past missing columns, so reaching here means
    // the code table itself is unavailable — report it instead of a 500.
    if (isDiscountSchemaMissing(err)) {
      return NextResponse.json(
        { error: "NOT_PROVISIONED", provisioned: false },
        { status: 503 }
      );
    }
    throw err;
  }
}

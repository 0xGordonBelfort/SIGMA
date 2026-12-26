// Creator-subscription settings — the creator's own monetization
// switch + monthly price.
//
//   GET → {
//     migrated,                // false pre-migration (UI disables the card)
//     entitled,                // live Matrix OR ACTIVE-org owner (locked
//                              //   decision — Delta seats do NOT qualify)
//     enabled, priceUsd,       // current settings (enabled always false
//                              //   when never configured)
//     subscriberCount,         // live (ACTIVE|GRACE) subscriber rows
//     estMonthlyNetUsd,        // subscriberCount × price × (1 - fee)
//     payoutWalletMissing,     // no wallet to pay: the checkout refuses
//   }                          //   every sale (CREATOR_WALLET_MISSING)
//   PUT { enabled, priceUsd } →
//     400 PRICE_OUT_OF_BOUNDS ($1–$500) / INVALID_BODY
//     403 NOT_ENTITLED  (no live Matrix / ACTIVE org)
//     503 NOT_MIGRATED  (tables absent — the coordinated migration
//                        hasn't run; docs/badge-system-migration.md)
//
// Price changes GRANDFATHER existing subscribers: their
// CreatorSubscription rows carry the price they were sold at and live
// renewals keep it (see createOrExtendCreatorSub); only NEW subs and
// fully-lapsed re-purchases pay the new price.
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import {
  canEnableCreatorSubs,
  countActiveSubscribers,
  creatorSubsMigrated,
  getCreatorSubSettings,
  upsertCreatorSubSettings,
} from "@/lib/creatorSubs";
import {
  CREATOR_SUB_MIN_USD,
  CREATOR_SUB_MAX_USD,
  creatorSubSplit,
} from "@/lib/pricing";
import { payoutWallet } from "@/lib/referralCore";

const PutSchema = z.object({
  enabled: z.boolean(),
  // Whole-dollar-or-cents monthly price; bounds enforced below so the
  // error is a readable code, not a Zod blob.
  priceUsd: z.number().finite(),
});

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const [migrated, entitled, settings, subscriberCount] = await Promise.all([
    creatorSubsMigrated(),
    canEnableCreatorSubs(user.id),
    getCreatorSubSettings(user.id),
    countActiveSubscribers(user.id),
  ]);

  const priceUsdCents = settings?.priceUsdCents ?? null;
  const estMonthlyNetUsd =
    settings?.enabled && priceUsdCents
      ? (subscriberCount * creatorSubSplit(priceUsdCents).creatorNetCents) / 100
      : 0;

  return NextResponse.json({
    migrated,
    entitled,
    enabled: settings?.enabled ?? false,
    priceUsd: priceUsdCents !== null ? priceUsdCents / 100 : null,
    subscriberCount,
    estMonthlyNetUsd,
    payoutWalletMissing: payoutWallet(user) === null,
  });
}

export async function PUT(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof PutSchema>;
  try {
    body = PutSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const priceUsdCents = Math.round(body.priceUsd * 100);
  if (
    priceUsdCents < CREATOR_SUB_MIN_USD * 100 ||
    priceUsdCents > CREATOR_SUB_MAX_USD * 100
  ) {
    return NextResponse.json(
      {
        error: "PRICE_OUT_OF_BOUNDS",
        minUsd: CREATOR_SUB_MIN_USD,
        maxUsd: CREATOR_SUB_MAX_USD,
      },
      { status: 400 }
    );
  }

  // Badge entitlement — the locked decision: live Matrix OR ACTIVE-org
  // ownership. Checked on every write (a lapsed badge can't KEEP
  // toggling; existing subscriber content simply stops being extended).
  if (!(await canEnableCreatorSubs(user.id))) {
    return NextResponse.json({ error: "NOT_ENTITLED" }, { status: 403 });
  }

  const ok = await upsertCreatorSubSettings(
    user.id,
    body.enabled,
    priceUsdCents
  );
  if (!ok) {
    return NextResponse.json({ error: "NOT_MIGRATED" }, { status: 503 });
  }

  const subscriberCount = await countActiveSubscribers(user.id);
  return NextResponse.json({
    ok: true,
    enabled: body.enabled,
    priceUsd: priceUsdCents / 100,
    subscriberCount,
    estMonthlyNetUsd:
      (subscriberCount * creatorSubSplit(priceUsdCents).creatorNetCents) / 100,
    payoutWalletMissing: payoutWallet(user) === null,
  });
}

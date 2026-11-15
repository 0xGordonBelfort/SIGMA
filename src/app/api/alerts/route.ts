// /api/alerts — the ONE place an alert is created or listed.
//
// Founder 2026-08-27: every alert bell in the app posts here, and the
// center dock's Alerts panel reads here. No surface keeps a private
// store; the localStorage `sigma:price-alerts` rows the Terminal drawer
// used to write were never evaluated and are not migrated.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { resolveExternalToken } from "@/lib/communities/externalCommunity";
import {
  ALERT_DIRECTIONS,
  ALERT_METRICS,
  MAX_ALERTS_PER_USER,
  type AlertDirection,
  type AlertMetric,
} from "@/lib/alerts";

export const dynamic = "force-dynamic";

/** Decimal(20,12) — reject anything the column cannot hold rather than
 *  letting Postgres round a threshold silently into a different alert. */
const MAX_THRESHOLD = 1e8;

export async function GET(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const where: { userId: string; status?: "ARMED" | "TRIGGERED" | "DISABLED" } = {
    userId: me.id,
  };
  if (status === "ARMED" || status === "TRIGGERED" || status === "DISABLED") {
    where.status = status;
  }

  const rows = await prisma.alert.findMany({
    where,
    orderBy: [{ triggeredAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: MAX_ALERTS_PER_USER,
  });

  return NextResponse.json({
    alerts: rows.map((a) => ({
      id: a.id,
      subjectKind: a.subjectKind,
      subjectId: a.subjectId,
      subjectLabel: a.subjectLabel,
      metric: a.metric,
      direction: a.direction,
      // Decimals cross the wire as strings — a float here would round a
      // sub-cent threshold into a different alert than the one stored.
      threshold: a.threshold.toString(),
      status: a.status,
      triggeredValue: a.triggeredValue?.toString() ?? null,
      triggeredAt: a.triggeredAt?.toISOString() ?? null,
      repeat: a.repeat,
      lastCheckedAt: a.lastCheckedAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
    })),
  });
}

export async function POST(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const b = body as {
    subjectId?: unknown;
    subjectLabel?: unknown;
    metric?: unknown;
    direction?: unknown;
    threshold?: unknown;
    repeat?: unknown;
  };

  const subjectId = typeof b.subjectId === "string" ? b.subjectId.trim() : "";
  const subjectLabel =
    typeof b.subjectLabel === "string" ? b.subjectLabel.trim().slice(0, 64) : "";
  const metric = b.metric as AlertMetric;
  const direction = b.direction as AlertDirection;
  const threshold =
    typeof b.threshold === "number" ? b.threshold : Number(b.threshold);

  if (!subjectId || !subjectLabel) {
    return NextResponse.json({ error: "SUBJECT_REQUIRED" }, { status: 400 });
  }
  if (!ALERT_METRICS.includes(metric)) {
    return NextResponse.json({ error: "INVALID_METRIC" }, { status: 400 });
  }
  if (!ALERT_DIRECTIONS.includes(direction)) {
    return NextResponse.json({ error: "INVALID_DIRECTION" }, { status: 400 });
  }
  // `>=`, not `>`: MAX_THRESHOLD is the column's capacity, so exactly
  // 100000000 was accepted here and then raised 22003 inside an un-caught
  // prisma.alert.create — an unexplained 500 rendered as "Couldn't save that
  // alert." The accepted range and the storable range now coincide.
  if (!Number.isFinite(threshold) || Math.abs(threshold) >= MAX_THRESHOLD) {
    return NextResponse.json({ error: "INVALID_THRESHOLD" }, { status: 400 });
  }
  // A price or market cap below zero is not a threshold anyone can mean.
  if (metric !== "CHANGE_24H" && threshold <= 0) {
    return NextResponse.json({ error: "INVALID_THRESHOLD" }, { status: 400 });
  }

  // ── ONLY ARM WHAT THE SWEEP CAN PRICE ──
  // runAlertSweep prices a subject from its TokenLaunch row or, for an
  // external token, the screener's MarketToken index. A subject in neither
  // would sit ARMED forever without ever firing — refused here instead, so
  // the bell says it could not be set rather than showing a dead alert.
  const priceable =
    (await prisma.tokenLaunch.findUnique({ where: { mint: subjectId }, select: { id: true } })) !==
      null || (await resolveExternalToken(subjectId).catch(() => null)) !== null;
  if (!priceable) {
    return NextResponse.json({ error: "UNPRICEABLE_SUBJECT" }, { status: 422 });
  }

  const count = await prisma.alert.count({ where: { userId: me.id } });
  if (count >= MAX_ALERTS_PER_USER) {
    return NextResponse.json(
      { error: "TOO_MANY_ALERTS", limit: MAX_ALERTS_PER_USER },
      { status: 409 }
    );
  }

  // Arming the same condition twice is a no-op, not a duplicate row: the
  // second bell tap on the same token would otherwise double-notify.
  //
  // ⚠️ BEST-EFFORT ONLY — this is check-then-act, and so is the count cap
  // above. No @@unique backs the tuple (see model Alert in
  // prisma/schema.prisma), so two CONCURRENT identical POSTs from one user can
  // both miss this findFirst and both create: duplicate ARMED rows that each
  // fire their own notification on every sweep, and parallel creates at the
  // limit can push a user past MAX_ALERTS_PER_USER. Wrapping these statements
  // in a transaction would NOT fix it at read-committed isolation; the real
  // fix is the unique index, which needs a migration (not done here).
  const existing = await prisma.alert.findFirst({
    where: {
      userId: me.id,
      subjectKind: "TOKEN",
      subjectId,
      metric,
      direction,
      threshold,
      status: { in: ["ARMED", "DISABLED"] },
    },
  });
  if (existing) {
    // Pressing "Set alert" is an explicit "watch this again" gesture, so it
    // CLEARS any standing trip — the same reset PATCH {status:"ARMED"} does at
    // /api/alerts/[id]. Without this, a repeat alert that has already fired
    // stays edge-blocked (see rule 4 in src/lib/alerts.ts) and re-arming from
    // the bell would silently do nothing.
    //
    // It also fixes a pre-existing rough edge on the DISABLED path, which
    // re-armed to ARMED while leaving "fired at 14:02" attached to a row that
    // is once again merely watching.
    const needsReset =
      existing.status !== "ARMED" ||
      existing.triggeredAt !== null ||
      existing.triggeredValue !== null;
    const rearmed = needsReset
      ? await prisma.alert.update({
          where: { id: existing.id },
          data: { status: "ARMED", triggeredAt: null, triggeredValue: null },
        })
      : existing;
    return NextResponse.json({ alert: { id: rearmed.id }, deduped: true });
  }

  const created = await prisma.alert.create({
    data: {
      userId: me.id,
      subjectKind: "TOKEN",
      subjectId,
      subjectLabel,
      metric,
      direction,
      threshold,
      repeat: b.repeat === true,
    },
    select: { id: true },
  });

  return NextResponse.json({ alert: created }, { status: 201 });
}

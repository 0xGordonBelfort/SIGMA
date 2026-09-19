// CSV export of every PAID super chat. Admin only. Streams via a single
// query (server pages naturally for moderate volumes; if this grows past
// ~50k rows we'd switch to a streaming/chunked response).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin";

// CSV cell escape — wraps in double quotes when needed and doubles any
// embedded quotes so the output round-trips through Excel/Sheets cleanly.
//
// It also neutralizes CSV injection: Excel/Sheets parse a cell starting with
// = + - @ (or a tab/CR) as a FORMULA, so a super-chat message or stream title
// — both attacker-authored — would execute against the admin who opens this
// export. A leading apostrophe forces the cell to text. The @handle cells pay
// the same apostrophe; that is the cost of one uniform guard, not a bug.
function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\n\r]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

export async function GET() {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const rows = await prisma.superChat.findMany({
    where: { status: "PAID" },
    orderBy: { paidAt: "desc" },
    include: {
      sender: { select: { username: true, email: true } },
      stream: {
        select: {
          id: true,
          title: true,
          creator: { select: { username: true, email: true } },
        },
      },
    },
  });

  const header = [
    "id",
    "paidAtIso",
    "streamId",
    "streamTitle",
    "senderHandle",
    "recipientHandle",
    "method",
    "amountUsd",
    "creatorPayoutUsd",
    "platformPayoutUsd",
    "txHash",
    "stripePaymentId",
    "message",
  ].join(",");

  const lines = rows.map((r) =>
    [
      r.id,
      r.paidAt ? r.paidAt.toISOString() : "",
      r.stream.id,
      csvCell(r.stream.title),
      csvCell(`@${r.sender.username}`),
      csvCell(`@${r.stream.creator.username}`),
      r.method,
      (r.amountUsd).toFixed(2),
      (r.creatorAmountCents / 100).toFixed(2),
      (r.platformAmountCents / 100).toFixed(2),
      csvCell(r.txHash ?? ""),
      csvCell(r.stripePaymentId ?? ""),
      csvCell(r.message),
    ].join(",")
  );

  const body = [header, ...lines].join("\n") + "\n";

  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="sigma-super-chats-${new Date()
        .toISOString()
        .slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}

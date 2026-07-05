/* eslint-disable no-console */
// Adversarial probe: does Prisma 5.22 emit a NATIVE `INSERT ... ON CONFLICT`
// for speakRequest/coHostInvite upserts (a) with the relation `include`
// (current code) and (b) without it (proposed fix)?
//
// Runs inside an interactive transaction that always throws -> ROLLBACK, so
// the dev DB is left untouched. Query log tells us which path ran:
//   emulated: SELECT ... then INSERT (2+ statements for the upsert)
//   native:   single INSERT ... ON CONFLICT ... DO UPDATE
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({ log: [{ emit: "event", level: "query" }] });

const captured: string[] = [];
prisma.$on("query", (e) => captured.push(e.query));

async function probe(label: string, fn: (tx: any) => Promise<any>) {
  captured.length = 0;
  try {
    await prisma.$transaction(async (tx) => {
      await fn(tx);
      throw new Error("ROLLBACK");
    });
  } catch (err: any) {
    if (err?.message !== "ROLLBACK") {
      console.log(`[${label}] ERROR:`, err?.code ?? "", err?.message?.slice(0, 200));
    }
  }
  // Drop BEGIN/COMMIT/ROLLBACK noise
  const stmts = captured.filter((q) => !/^(BEGIN|COMMIT|ROLLBACK)/i.test(q.trim()));
  console.log(`\n===== ${label} — ${stmts.length} statement(s) =====`);
  for (const s of stmts) console.log("  |", s.slice(0, 220));
  const native = stmts.some((s) => /ON CONFLICT/i.test(s));
  console.log(`  => ${native ? "NATIVE (ON CONFLICT)" : "EMULATED (no ON CONFLICT seen)"}`);
}

async function main() {
  // Need real FK targets or the insert fails before logging is meaningful.
  const stream = await prisma.stream.findFirst({ select: { id: true } });
  const user = await prisma.user.findFirst({ select: { id: true } });
  if (!stream || !user) {
    console.log("No stream/user rows in dev DB; cannot probe.");
    return;
  }
  console.log("Using stream", stream.id, "user", user.id);

  // (a) CURRENT code shape: upsert WITH relation include
  await probe("speakRequest upsert WITH include (current)", (tx) =>
    tx.speakRequest.upsert({
      where: { streamId_userId_kind: { streamId: stream.id, userId: user.id, kind: "HAND" } },
      update: { status: "PENDING", createdAt: new Date(), resolvedAt: null },
      create: { streamId: stream.id, userId: user.id, kind: "HAND", status: "PENDING" },
      include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
    })
  );

  // (b) FIX shape: same upsert WITHOUT include
  await probe("speakRequest upsert NO include (fix)", (tx) =>
    tx.speakRequest.upsert({
      where: { streamId_userId_kind: { streamId: stream.id, userId: user.id, kind: "HAND" } },
      update: { status: "PENDING", createdAt: new Date(), resolvedAt: null },
      create: { streamId: stream.id, userId: user.id, kind: "HAND", status: "PENDING" },
    })
  );

  // (c) CURRENT coHostInvite shape WITH include
  await probe("coHostInvite upsert WITH include (current)", (tx) =>
    tx.coHostInvite.upsert({
      where: { streamId_invitedUserId: { streamId: stream.id, invitedUserId: user.id } },
      update: { invitedById: user.id, status: "PENDING", createdAt: new Date(), respondedAt: null },
      create: { streamId: stream.id, invitedById: user.id, invitedUserId: user.id, status: "PENDING" },
      include: {
        invitedBy: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        stream: { select: { id: true, title: true, mode: true } },
      },
    })
  );

  // (d) FIX coHostInvite shape WITHOUT include
  await probe("coHostInvite upsert NO include (fix)", (tx) =>
    tx.coHostInvite.upsert({
      where: { streamId_invitedUserId: { streamId: stream.id, invitedUserId: user.id } },
      update: { invitedById: user.id, status: "PENDING", createdAt: new Date(), respondedAt: null },
      create: { streamId: stream.id, invitedById: user.id, invitedUserId: user.id, status: "PENDING" },
    })
  );

  await prisma.$disconnect();
}

main();

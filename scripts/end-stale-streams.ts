// end-stale-streams — one-shot cleanup for streams stuck in status=LIVE.
//
// When egress dies, a host closes the tab, or a local test is abandoned, the
// Stream row can linger as status=LIVE with a dead/empty hlsUrl. The /streams
// dedupe can then surface that ghost instead of a real space (hero/cards stuck
// on the cover). This flips the chosen rows to ENDED, stops their LiveKit egress,
// and clears egressId + hlsUrl so they drop out of the live query.
//
// DRY RUN by default — it just LISTS every LIVE stream. Pass ids / --all / --host
// to actually end them.
//
//   npm run end-streams                         # list LIVE streams (no changes)
//   npm run end-streams -- <id> [<id> ...]      # end the given stream(s)
//   npm run end-streams -- --all                # end EVERY currently-LIVE stream
//   npm run end-streams -- --host <username>    # end every LIVE stream for a host
//
// Env (read from .env on PrismaClient init): DATABASE_URL, plus LIVEKIT_* to stop
// a live egress (clearing the DB fields works even without them). This mirrors the
// app's end-space teardown (status flip + stopStreamEgress); it omits the client
// broadcast / bot stop, which are no-ops for already-dead ghost rows.
import { PrismaClient, Prisma } from "@prisma/client";
import { EgressClient } from "livekit-server-sdk";

const prisma = new PrismaClient(); // instantiating loads .env into process.env

/** Best-effort LiveKit egress stop. The row's hlsUrl/egressId are cleared in the
 *  DB regardless; this just stops a still-billable egress when creds are present. */
async function stopEgressBestEffort(egressId: string | null): Promise<void> {
  if (!egressId) return;
  const url = process.env.LIVEKIT_URL;
  const key = process.env.LIVEKIT_API_KEY;
  const secret = process.env.LIVEKIT_API_SECRET;
  if (!url || !key || !secret) {
    console.warn(`  (skipped LiveKit stopEgress for ${egressId} — LIVEKIT_* not set)`);
    return;
  }
  await new EgressClient(url, key, secret).stopEgress(egressId).catch((e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`  (LiveKit stopEgress(${egressId}) failed — already dead? ${msg})`);
  });
}

async function main() {
  const args = process.argv.slice(2);
  const all = args.includes("--all");
  const hostIdx = args.indexOf("--host");
  const hostUsername = hostIdx !== -1 ? args[hostIdx + 1] : undefined;
  // --host with no following username would otherwise silently fall through to a
  // dry run — fail loudly instead so the operator knows it did nothing.
  if (hostIdx !== -1 && (!hostUsername || hostUsername.startsWith("--"))) {
    console.error("[end-streams] --host requires a username, e.g. --host max");
    await prisma.$disconnect();
    process.exit(1);
  }
  const ids = args.filter((a) => !a.startsWith("--") && a !== hostUsername);

  // No selector → DRY RUN: just list every LIVE stream so you can see what's there.
  if (!all && !hostUsername && ids.length === 0) {
    const live = await prisma.stream.findMany({
      where: { status: "LIVE" },
      select: {
        id: true, title: true, mode: true, egressId: true, hlsUrl: true,
        startedAt: true, creator: { select: { username: true } },
      },
      orderBy: { startedAt: "desc" },
    });
    console.log(`LIVE streams: ${live.length}`);
    for (const s of live) {
      console.log(
        `  ${s.id}  @${s.creator.username}  ${s.mode}  egress=${s.egressId ?? "—"}  hls=${s.hlsUrl ? "set" : "null"}  "${s.title}"`
      );
    }
    console.log(
      "\nNothing ended (dry run). Re-run with stream ids, --all, or --host <username> to end them."
    );
    await prisma.$disconnect();
    return;
  }

  // Resolve targets.
  let where: Prisma.StreamWhereInput = { status: "LIVE" };
  if (hostUsername) {
    const u = await prisma.user.findUnique({
      where: { username: hostUsername },
      select: { id: true },
    });
    if (!u) {
      console.error(`[end-streams] no user @${hostUsername}`);
      await prisma.$disconnect();
      process.exit(1);
    }
    where = { status: "LIVE", creatorId: u.id };
  } else if (ids.length) {
    where = { status: "LIVE", id: { in: ids } };
  }
  // (--all leaves where = { status: "LIVE" })

  const targets = await prisma.stream.findMany({
    where,
    select: { id: true, title: true, egressId: true },
  });
  if (!targets.length) {
    console.log("[end-streams] no matching LIVE streams.");
    await prisma.$disconnect();
    return;
  }

  let ended = 0;
  for (const s of targets) {
    // Atomic LIVE→ENDED so we never clobber a stream someone else just ended.
    const res = await prisma.stream.updateMany({
      where: { id: s.id, status: "LIVE" },
      data: { status: "ENDED", endedAt: new Date(), egressId: null, hlsUrl: null },
    });
    if (!res.count) {
      console.log(`[end-streams] ${s.id} — already not LIVE, skipped`);
      continue;
    }
    await stopEgressBestEffort(s.egressId);
    ended++;
    console.log(`[end-streams] ended ${s.id} "${s.title}"`);
  }
  console.log(`[end-streams] done: ${ended}/${targets.length} ended.`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error("[end-streams] failed:", e);
  await prisma.$disconnect();
  process.exit(1);
});

// Prisma seed entry point.
//
// Run via `npx prisma db seed` (uses the `prisma.seed` config in
// package.json). Currently provisions the singleton Max AI system
// user. Add more idempotent seed calls below as the platform grows
// system-identity needs (e.g. a "founder" placeholder, a treasury
// wallet user, moderation bots).
//
// Every seed step MUST be idempotent — `prisma db seed` runs on
// fresh DBs, on every CI test setup, and ad-hoc by operators
// recovering a drifted DB. Failing seeds break the dev loop, and
// non-idempotent ones corrupt data. Stick to upserts.

import { PrismaClient } from "@prisma/client";
import { ensureMaxAIUser } from "../src/lib/max/bootstrap";

const prisma = new PrismaClient();

async function main() {
  console.log("[seed] ensuring Max AI user row…");
  const maxAI = await ensureMaxAIUser(prisma);
  console.log(
    `[seed] Max AI row OK: id=${maxAI.id} username=${maxAI.username}`
  );
}

main()
  .catch((err) => {
    console.error("[seed] failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

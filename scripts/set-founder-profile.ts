/**
 * set-founder-profile — point the founder's EXISTING row at the right handle
 * and display name after the 2026-07-28 dev-database wipe.
 *
 * ────────────────────────────────────────────────────────────────────────
 * WHY THIS DOES NOT INSERT THE ROW
 * ────────────────────────────────────────────────────────────────────────
 * `User.supabaseId` mirrors Supabase's auth.users.id, and getCurrentUser()
 * finds the account by THAT column (src/lib/auth.ts). Its P2002 recovery
 * re-looks-up by supabaseId only — never by email. So a hand-inserted row
 * with a null or invented supabaseId produces, on the founder's next login:
 *
 *     findUnique({ supabaseId }) -> miss
 *     create({ email: FOUNDER_EMAIL }) -> P2002 (email is @unique)
 *     recovery findUnique({ supabaseId }) -> miss again
 *     ...4 attempts... -> throw
 *
 * i.e. a hard 500 on every authenticated request, with no way in. Inserting
 * the row is strictly worse than not having it.
 *
 * The correct sequence needs no invented identity and no service-role key:
 *
 *   1. The founder signs in once at /login with FOUNDER_EMAIL.
 *      getCurrentUser() auto-provisions the row with the REAL supabaseId.
 *      getFounderUser() (an email lookup) resolves from that moment, and
 *      isAdminUser() already matches on email regardless.
 *   2. Run this script to set the handle / display name / avatar / banner.
 *
 * ────────────────────────────────────────────────────────────────────────
 * USAGE (read-only by default — prints the plan and changes nothing):
 *
 *   npx tsx scripts/set-founder-profile.ts
 *   npx tsx scripts/set-founder-profile.ts --apply \
 *     --username=winnercircle \
 *     --displayName="Winner Circle"
 *
 * Optional: --avatarUrl=<url> --bannerUrl=<url>
 *
 * SAFETY: UPDATE-only. It never inserts, never deletes, and refuses to run
 * if the founder row is absent (telling you to log in first) or if the
 * requested handle already belongs to someone else.
 */

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const email = process.env.FOUNDER_EMAIL?.trim().toLowerCase();

  if (!email) {
    console.error(
      "FOUNDER_EMAIL is not set. It has no hardcoded fallback by design " +
        "(src/lib/admin.ts) — set it in .env before running this."
    );
    process.exit(1);
  }

  const founder = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      bannerUrl: true,
      supabaseId: true,
    },
  });

  if (!founder) {
    console.error(
      `No user with email ${email}.\n\n` +
        "Do NOT insert one by hand — a row whose supabaseId doesn't match the\n" +
        "real Supabase auth user bricks login (see the header of this file).\n\n" +
        "Instead: sign in once at http://localhost:3050/login as that address.\n" +
        "The row is provisioned automatically with the correct supabaseId, and\n" +
        "founder features resolve immediately. Then re-run this script."
    );
    process.exit(1);
  }

  if (!founder.supabaseId) {
    console.warn(
      "WARNING: this row has NO supabaseId, so it was not created by the\n" +
        "normal login path. Signing in will fail with P2002 on the email\n" +
        "unique. Fix that before relying on it.\n"
    );
  }

  const next = {
    username: arg("username"),
    displayName: arg("displayName"),
    avatarUrl: arg("avatarUrl"),
    bannerUrl: arg("bannerUrl"),
  };

  // Guard the handle against colliding with a different account.
  if (next.username && next.username !== founder.username) {
    const taken = await prisma.user.findUnique({
      where: { username: next.username },
      select: { id: true },
    });
    if (taken && taken.id !== founder.id) {
      console.error(`Handle @${next.username} already belongs to another account.`);
      process.exit(1);
    }
  }

  const data = Object.fromEntries(
    Object.entries(next).filter(([, v]) => v !== undefined)
  );

  console.log("Founder row:", founder);
  if (Object.keys(data).length === 0) {
    console.log("\nNo field flags passed — nothing to change. (Inspect-only run.)");
    return;
  }
  console.log("\nWould apply:", data);

  if (!apply) {
    console.log("\nDry run. Re-run with --apply to write these changes.");
    return;
  }

  const updated = await prisma.user.update({
    where: { id: founder.id },
    data,
    select: {
      id: true,
      email: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      bannerUrl: true,
    },
  });
  console.log("\nUpdated:", updated);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

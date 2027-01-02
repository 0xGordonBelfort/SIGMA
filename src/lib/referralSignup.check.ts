// Who brought somebody in, from the field on the sign-up step to the row that pays them.
//
// The real POST /api/me/bootstrap on a pretend account and a pretend database: the step's
// answer, an invite link, a wallet that was faster than the steps, a second visit, an old
// account that would like a referrer after all.
//
// Run: npx tsx --tsconfig tsconfig.json src/lib/referralSignup.check.ts

import { createRequire } from "node:module";
import { cleanInvite, isBlank, names } from "@/components/onboarding/steps/invite";

let passed = 0;
const failed: string[] = [];
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed.push(what);
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
};
const section = (title: string) => console.log(`\n${title}`);

/* ───────────── the server ───────────── */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

type Person = { id: string; username: string; referralCode: string };
const ANNA: Person = { id: "u-anna", username: "anna", referralCode: "cm5annacode0001" };
const BEN: Person = { id: "u-ben", username: "ben_trades", referralCode: "cm5bencode00002" };

type Account = Person & {
  email: string;
  supabaseId: string | null;
  createdAt: Date;
  embeddedWalletAddress: string | null;
  walletAddress: string | null;
  bitcoinAddress: string | null;
  ethereumAddress: string | null;
  referredByCode: string | null;
  greenDiamonds: bigint;
};
let me: Account;
/** The auth account: what sign-in parked on it, and whether the steps ever ended. */
let auth: { app_metadata: Record<string, unknown>; user_metadata: Record<string, unknown> } | null;
/** The row that pays: whose people this account is one of. */
let row: { referrerId: string; code: string } | null;
/** The database stops answering once, right before the row is written. */
let cutOff = false;

function somebodyNew(a: { minutesOld?: number; wallet?: boolean; link?: string; finished?: boolean } = {}) {
  me = {
    id: "u-new", username: "newcomer", referralCode: "cm5newcode00003", email: "newcomer@example.com", supabaseId: "0123456789ab",
    createdAt: new Date(Date.now() - (a.minutesOld ?? 2) * MINUTE),
    embeddedWalletAddress: a.wallet ? "11111111111111111111111111111112" : null,
    walletAddress: null, bitcoinAddress: null, ethereumAddress: null, referredByCode: null, greenDiamonds: 0n,
  };
  auth = {
    app_metadata: a.finished ? { sigma_onboarded: new Date().toISOString() } : {},
    user_metadata: a.link ? { referrer: a.link } : {},
  };
  row = null;
}

const people = () => [ANNA, BEN, me];
(globalThis as { prisma?: unknown }).prisma = {
  user: {
    findFirst: async () => null,
    findUnique: async ({ where }: { where: { username?: string; referralCode?: string } }) =>
      people().find((p) => (where.username ? p.username === where.username : where.referralCode ? p.referralCode === where.referralCode : false)) ?? null,
    update: async ({ data }: { data: Partial<Account> }) => Object.assign(me, data),
  },
  wallet: { count: async () => 0 },
  affiliate: {
    findUnique: async () => (row ? { id: "a-row" } : null),
    upsert: async ({ create }: { create: { referrerId: string; code: string } }) => {
      if (cutOff) {
        cutOff = false;
        throw new Error("the connection is gone");
      }
      row ??= { referrerId: create.referrerId, code: create.code };
      return row;
    },
  },
};

const load = createRequire(__filename);
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
stand("server-only", {});
stand("@/lib/auth", { getCurrentUser: async () => ({ ...me }), getAuthUser: async () => auth });
stand("@/lib/admin", { getFounderUser: async () => null });
stand("@/lib/notifications", { createNotification: async () => undefined });
stand("@/lib/handle-validation", { validateHandleFull: async () => null });

const warned = console.warn;
console.warn = (...said: unknown[]) => {
  if (!String(said[0]).startsWith("[bootstrap] no founder")) warned(...said);
};

/** The end of the steps: what the page sends. */
async function theEnd(referrer?: string): Promise<{ status: number; referrerLinked?: boolean }> {
  const { POST } = load("@/app/api/me/bootstrap/route") as { POST: (r: Request) => Promise<Response> };
  const res = await POST(
    new Request("https://sigma.test/api/me/bootstrap", { method: "POST", body: JSON.stringify({ username: me.username, ...(referrer ? { referrer } : {}) }) })
  );
  return { status: res.status, ...((await res.json()) as object) };
}
/** Who is paid for this account now. */
const paid = () => row?.referrerId ?? null;

async function main() {
  section("the field");
  for (const [typed, kept] of [
    ["@anna", "@anna"],
    ["anna", "anna"],
    [" @anna ", "@anna"],
    ["@@anna!", "@anna"],
    ["cm5annacode0001", "cm5annacode0001"],
    ["https://sigmadex.io/?ref=cm5annacode0001", "cm5annacode0001"],
    ["sigmadex.io/signup?next=%2Ffeed&ref=%40anna", "@anna"],
    ["https://sigmadex.io/profile/ben_trades?tab=portfolio", "ben_trades"],
    ["https://sigmadex.io/?ref=%E0%A4%A", "E0A4A"],
    ["<script>", "script"],
    ["a".repeat(60), "a".repeat(40)],
  ] as const) {
    say(cleanInvite(typed) === kept, `"${typed.slice(0, 48)}" is taken as "${kept.slice(0, 20)}"`, cleanInvite(typed));
  }
  say(isBlank("") && isBlank("@") && !isBlank("a"), "an empty field, or only the @, asks nobody");
  const anna = { username: "anna", displayName: null, avatarUrl: null };
  say(names("@Anna", anna) && names("anna", anna) && !names("ann", anna) && !names("anna", null), "a handle already looked up is known again, whatever its case");

  section("the answer given at the step");
  somebodyNew();
  let end = await theEnd("@anna");
  say(end.status === 200 && end.referrerLinked === true && paid() === ANNA.id, "a handle brings in its person", { end, row });
  say(row?.code === ANNA.referralCode && me.referredByCode === "@anna", "…with their code on the row, and what was typed beside it", { row, kept: me.referredByCode });
  somebodyNew();
  await theEnd(ANNA.referralCode);
  say(paid() === ANNA.id, "a code does the same", row);
  somebodyNew();
  await theEnd("@BEN_trades");
  say(paid() === BEN.id, "a handle in capitals does too", row);
  somebodyNew();
  end = await theEnd("@nobody_here");
  say(end.status === 200 && end.referrerLinked === false && paid() === null, "a name nobody has brings in nobody, and the sign-up ends all the same", { end, row });
  say(me.referredByCode === null, "…nor is it kept: it would lower this account's fees", me.referredByCode);
  end = await theEnd("@ben_trades");
  say(end.referrerLinked === true && paid() === BEN.id, "…and the right one can still be given after it", { end, row });
  somebodyNew();
  await theEnd("@newcomer");
  say(paid() === null, "nobody brings in themselves, by handle", row);
  await theEnd(me.referralCode);
  say(paid() === null, "…or by code", row);

  section("an invite link");
  somebodyNew({ link: ANNA.referralCode });
  await theEnd();
  say(paid() === ANNA.id, "its sender is the one, without a word at the step", row);
  somebodyNew({ link: ANNA.referralCode, wallet: true });
  await theEnd();
  say(paid() === ANNA.id, "…also when the wallet was linked before the steps ended", row);
  somebodyNew({ link: ANNA.referralCode });
  await theEnd("@ben_trades");
  say(paid() === BEN.id, "a name given at the step goes before the link", row);
  somebodyNew({ link: ANNA.referralCode });
  auth!.user_metadata.referrer = null;
  await theEnd();
  say(paid() === null, "a sender taken out at the step is not brought back", row);

  section("once");
  somebodyNew();
  await theEnd("@anna");
  end = await theEnd("@ben_trades");
  say(end.status === 200 && paid() === ANNA.id && me.referredByCode === "@anna", "whoever stands is not moved by a later call", { end, row, kept: me.referredByCode });
  somebodyNew();
  cutOff = true;
  await theEnd("@anna").catch(() => undefined);
  say(paid() === null && me.referredByCode === "@anna", "cut off before the row: what was typed is kept", { row, kept: me.referredByCode });
  await theEnd();
  say(paid() === ANNA.id, "…and the next call makes the row from it", row);

  section("how long");
  somebodyNew({ minutesOld: 29, finished: true });
  await theEnd("@anna");
  say(paid() === ANNA.id, "29 minutes old: still signing up", row);
  somebodyNew({ minutesOld: 31, finished: true, wallet: true });
  end = await theEnd("@anna");
  say(end.status === 200 && paid() === null && me.referredByCode === null, "31 minutes old with the steps behind it: too late, and nothing is written down", { row, kept: me.referredByCode });
  somebodyNew({ minutesOld: (2 * DAY) / MINUTE, link: ANNA.referralCode, wallet: true });
  await theEnd();
  say(paid() === ANNA.id, "two days old and never through the steps: still invited", row);
  somebodyNew({ minutesOld: (8 * DAY) / MINUTE, link: ANNA.referralCode });
  await theEnd("@ben_trades");
  say(paid() === null, "eight days old: no longer", row);
  somebodyNew({ minutesOld: (2 * DAY) / MINUTE, wallet: true });
  auth = null;
  await theEnd("@anna");
  say(paid() === null, "two days old, and the auth account cannot be read: not on its age alone", row);

  console.log(`\n${passed} passed, ${failed.length} failed`);
  if (failed.length > 0) process.exit(1);
}

void main();

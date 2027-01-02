// npx tsx --tsconfig tsconfig.json src/components/settings/phone/settings.check.ts

import { readFileSync } from "node:fs";
import { ALERTS, LANDED, alertsWords, cleaned, deleteProblem, emailProblem, howMany, looksLikeEmail, oneOrMany, openedBy, orgStatus, passwordNeeds, passwordProblem } from "./settings";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said === undefined ? "" : JSON.stringify(said));
  }
};
const same = (what: string, got: unknown, want: unknown) => check(what, JSON.stringify(got) === JSON.stringify(want), { got, want });
const source = (at: string) => readFileSync(new URL(at, import.meta.url), "utf8");

// ── the alerts ──
const every = (on: boolean) => Object.fromEntries(ALERTS.map(([key]) => [key, on])) as Record<(typeof ALERTS)[number][0], boolean>;
const all = every(true);
same("all of them on", alertsWords(all), "On");
same("two of them off", alertsWords({ ...all, notifLikes: false, notifQuotes: false }), "5 of 7");
same("none on", alertsWords(every(false)), "Off");
const card = source("../../../app/(app)/settings/NotificationsSettings.tsx");
same("the desktop's card has the same ones, in the same order", [...card.matchAll(/key: "(notif\w+)"/g)].map((m) => m[1]), ALERTS.map(([key]) => key));

// ── counts ──
same("blank while it is not known", howMany(null), "");
same("none", howMany(0), "None");
same("some", howMany(1_204), "1,204");
same("one goes by its name", oneOrMany(["Sigma"]), "Sigma");
same("more are counted", oneOrMany(["Sigma", "Orbital"]), "2");
const schema = source("../../../../prisma/schema.prisma");
const statuses = schema.match(/enum OrgStatus \{([^}]*)\}/)?.[1].match(/\w+/g) ?? [];
same("every status an organization can have is known here", statuses, ["PENDING_PAYMENT", "ACTIVE", "PAST_DUE", "CANCELED"]);
same("in words", statuses.map((s) => orgStatus(s).words), ["Not paid yet", "Active", "Payment overdue", "Ended"]);

// ── what an address opens ──
same("nothing asked", openedBy("?practice=1", ""), null);
same("paid by card", openedBy("?matrix=success", ""), { drawer: "matrix", paid: true });
same("the checkout was left", openedBy("?practice=1&matrix=cancel", "#reminders"), { drawer: "matrix", paid: false });
same("no checkout", openedBy("?matrix=unconfigured", ""), { drawer: "plan", cannot: true });
same("a plan already", openedBy("?matrix=already", ""), { drawer: "plan", cannot: false });
for (const landed of ["pending", "confirmed", "error"] as const) same(`a mail's link: ${landed}`, openedBy(`?email_change=${landed}`, ""), { drawer: "email", landed });
same("a profile's bell", openedBy("", "#reminders"), { drawer: "alerts" });
same("the stream's", openedBy("", "#stream-setup"), { drawer: "stream" });
same("made up", openedBy("?matrix=free&email_change=1", "#anything"), null);
same("its address afterwards", cleaned("https://sigma.test/settings?matrix=success&practice=1&email_change=error#reminders"), "/settings?practice=1");

// ── the e-mail ──
for (const good of ["you@example.com", " you+1@mail.example.co ", "a@b.io"]) check(`an address: ${good}`, looksLikeEmail(good));
for (const bad of ["", "you", "you@", "you@example", "you @example.com", "@example.com", "you@example.c"]) check(`not an address: ${bad}`, !looksLikeEmail(bad));

// ── the password ──
same("too short", passwordNeeds("1234567", ""), "At least 8 characters");
same("once", passwordNeeds("12345678", ""), "Type it again");
same("not alike", passwordNeeds("12345678", "12345679"), "The two don't match");
same("ready", passwordNeeds("12345678", "12345678"), null);

// ── every refusal has words of its own, and none of them a status word ──
const codesOf = (at: string) => [...new Set([...source(at).matchAll(/error: "([A-Z_]+)"/g)].map((m) => m[1]))];
const ASKED = new Set(["UNAUTHORIZED", "INVALID_BODY", "NO_AUTH_USER", "AUTH_UPDATE_FAILED", "DELETE_FAILED", "EMBEDDED_WALLET_NOT_EMPTY", "RATE_LIMITED"]);
for (const code of [...codesOf("../../../lib/accountDeletion.ts"), ...codesOf("../../../app/api/me/delete/route.ts")])
  check(`a deletion refused with ${code}`, ASKED.has(code) || deleteProblem(code) !== deleteProblem(null), code);
for (const code of codesOf("../../../app/api/me/email/route.ts").filter((c) => c === "RATE_LIMITED" || !ASKED.has(c))) check(`an e-mail refused with ${code}`, emailProblem(code) !== emailProblem(null), code);
const said = [...Object.values(LANDED).map((l) => l.words), ...["EMAIL_IN_USE", "EMAIL_NOT_ALLOWED", "RATE_LIMITED", null].map(emailProblem), ...["same_password", "weak_password", "session_expired", "over_request_rate_limit", null].map(passwordProblem), ...codesOf("../../../lib/accountDeletion.ts").map(deleteProblem), deleteProblem(null)];
const BAD = /devnet|testnet|deferred|not live|deployed|coming soon|available yet|sample|demo|preview|practice|paper|may have|might have|unclear|converting|bridge|route|signing|gas|database|custody|[A-Z]{2,}_/i;
for (const words of said) check(`plain words: ${words}`, !BAD.test(words) && words.length < 70, words);

console.log(`${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);

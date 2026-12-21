// /welcome: the signup award (the founder's canvas boards "10 · 1,000 Diamonds
// on signup" and Web-Reward, 2026-12-20). A new account lands here once its
// profile steps end (finished or skipped), sees its first 1,000 Diamond Points
// recorded and counted up, and leaves through "Start trading" to ?next= or
// /feed, where the optional tour waits behind a toast.
//
// THE GATES. /welcome lives OUTSIDE the (app) route group, so it never runs
// src/app/(app)/layout.tsx; it runs the same three checks itself, in the same
// order and with the same predicates, so the two cannot disagree:
//   1. signed in (a frozen account goes to /frozen, as the layout does);
//   2. agreed to the current consent (src/lib/consent-shared.ts), else
//      /consent, which is outside the group too; a dev preview session has no
//      Supabase account and is not asked, as in the layout;
//   3. onboarded (isOnboarded, the ONE predicate in onboarding-state.ts), else
//      /onboarding.
// Each sends the reader back here with ?next= kept, and each of those pages
// returns here only once its own condition holds, so this cannot loop.
//
// THE GRANT. Accounts created before the grants (GRANTS_FROM) are not owed
// one and go straight on to ?next= or /feed. Everyone else gets the award,
// which records the grant through POST /api/me/grants/signup before it shows
// the +1,000 (founder rule D10: the counter moves only on recorded points).
// The server pays it once per account, so coming back here never pays twice.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthUser, getCurrentUser, isFrozenSession } from "@/lib/auth";
import { hasCurrentConsent } from "@/lib/consent-shared";
import { GRANT_AMOUNT, isGrantEligible } from "@/lib/grants";
import {
  ONBOARDING_PATH,
  isOnboarded,
  isOnboardingGateEnforced,
  onboardedAtFromMeta,
  safeInternalPath,
} from "@/app/onboarding/onboarding-state";
import { SignupAward } from "@/components/rewards/SignupAward";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `Sigma: ${GRANT_AMOUNT.toLocaleString("en-US")} Diamonds on signup`,
};

const WELCOME_PATH = "/welcome";
const DEFAULT_NEXT = "/feed";

function landsOnWelcome(path: string): boolean {
  const pathname = path
    .split(/[?#]/, 1)[0]
    .toLowerCase()
    .replace(/\/+$/, "");
  return pathname === WELCOME_PATH || pathname.startsWith(`${WELCOME_PATH}/`);
}

/** Where "Start trading" goes: the ?next= the profile steps carried (same
 *  origin only, via safeInternalPath), or /feed. Never this page again: a
 *  ?next= that points back here (the gates pass this page's own address on)
 *  gives up the destination it carries. */
function startTradingTarget(value: unknown, depth = 0): string {
  const next = safeInternalPath(value, DEFAULT_NEXT);
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return DEFAULT_NEXT;
  }
  if (!landsOnWelcome(next) && !landsOnWelcome(decoded)) return next;
  if (depth >= 3) return DEFAULT_NEXT;
  const inner = new URL(next, "https://welcome.invalid").searchParams.get("next");
  return inner ? startTradingTarget(inner, depth + 1) : DEFAULT_NEXT;
}

export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const next = startTradingTarget((await searchParams).next);
  // This page's own address, with its ?next= kept, for the gates to return to.
  const here =
    next === DEFAULT_NEXT
      ? WELCOME_PATH
      : `${WELCOME_PATH}?next=${encodeURIComponent(next)}`;

  const user = await getCurrentUser();
  if (!user) {
    // A frozen account keeps a valid Supabase session, so /login would bounce
    // it straight back here; /frozen is terminal (see the (app) layout).
    if (await isFrozenSession()) redirect("/frozen");
    redirect(`/login?next=${encodeURIComponent(here)}`);
  }

  // The same cached Supabase lookup getCurrentUser() used.
  const authUser = await getAuthUser();
  if (authUser && !hasCurrentConsent(authUser.app_metadata)) {
    redirect(`/consent?next=${encodeURIComponent(here)}`);
  }

  if (
    isOnboardingGateEnforced() &&
    !isOnboarded({
      ...user,
      onboardedAt: onboardedAtFromMeta(authUser?.app_metadata),
    })
  ) {
    redirect(`${ONBOARDING_PATH}?next=${encodeURIComponent(here)}`);
  }

  if (!isGrantEligible(user)) redirect(next);

  return <SignupAward amount={GRANT_AMOUNT} next={next} />;
}

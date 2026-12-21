// /subscribe
//
// ?plan=maxx is MAXX AI's plan page (founder, 2026-12-20): $49 a month, the one
// subscription. Its Stripe checkout goes live when the backend migration lands
// (docs/maxx-ai-one-subscription.md), so for now the page shows "Checkout opens
// soon" and a waitlist that records intent on the account
// (/api/subscribe/waitlist). The tour's MAXX AI slide links here. The page is
// public: signed-out visitors see the plan and a sign-in link back to it.
//
// Every other URL keeps the retired page's redirect. The $18 access gate was
// removed (the app is free to enter), so the bare /subscribe gates no one. It
// stays a redirect rather than being deleted so any stale link or bookmark
// lands somewhere sensible instead of a dead billing wall: signed-in users go
// to the feed, anonymous users to login.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthUser, getCurrentUser, isFrozenSession } from "@/lib/auth";
import { safeInternalPath } from "@/app/onboarding/onboarding-state";
import { MaxxPlan } from "./SubscribeContent";

export const dynamic = "force-dynamic";

// `string | string[]`: a repeated query key arrives as an array.
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<Metadata> {
  const { plan } = await searchParams;
  return { title: plan === "maxx" ? "MAXX AI — Sigma" : "Sigma" };
}

/** Whether the account joined the MAXX AI waitlist: the record
 *  /api/subscribe/waitlist writes (app_metadata.sigma_waitlist.maxx), read
 *  here too so the first paint is already right. */
function joinedMaxx(appMetadata: unknown): boolean {
  if (!appMetadata || typeof appMetadata !== "object") return false;
  const lists = (appMetadata as Record<string, unknown>).sigma_waitlist;
  if (!lists || typeof lists !== "object") return false;
  const entry = (lists as Record<string, unknown>).maxx;
  return (
    !!entry &&
    typeof entry === "object" &&
    typeof (entry as { at?: unknown }).at === "string"
  );
}

/** The waitlist route's rule for `from` (where the visitor came from): a short
 *  slug, or "direct". */
function cleanFrom(v: unknown): string {
  if (typeof v !== "string") return "direct";
  const s = v.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(s) ? s : "direct";
}

export default async function SubscribePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  if (sp.plan !== "maxx") redirect(user ? "/feed" : "/login");

  // A frozen account is signed out everywhere and goes where the app sends it:
  // a sign-in link would bounce straight back here while its session is valid.
  if (!user && (await isFrozenSession())) redirect("/frozen");
  // The waitlist lives on the Supabase account, so a dev preview session (an
  // app row without an account) reads as signed out. This is the same cached
  // lookup getCurrentUser() just made.
  const authUser = user ? await getAuthUser() : null;

  const from = cleanFrom(sp.from);
  // Back goes where the link asked (the tour passes the slide to resume at),
  // else home. safeInternalPath keeps it a same-origin path.
  const next = safeInternalPath(sp.next, "");
  const here = new URLSearchParams({ plan: "maxx", from });
  if (next) here.set("next", next);

  return (
    <MaxxPlan
      signedIn={!!authUser}
      initialJoined={!!authUser && joinedMaxx(authUser.app_metadata)}
      from={from}
      backHref={next || (authUser ? "/feed" : "/")}
      signInHref={`/login?next=${encodeURIComponent(`/subscribe?${here}`)}`}
    />
  );
}

// Who unlocks the MAXX AI apps on the Connected Apps slide (ChatGPT, Grok,
// Claude). Decided HERE, on the server, from the account's own row, and asked
// again by every write (/api/me/ai-keys/[provider]); never from client state.
//
// TODAY ONLY ADMINS UNLOCK (isAdminUser: the isAdmin flag or FOUNDER_EMAIL).
// No Max AI subscription exists in the database yet: Subscribe only joins
// the waitlist (/api/subscribe/waitlist), and a place on a waitlist is not a
// subscription. So this reads none of: DEMO_MODE, the sigma_demo cookie,
// Supabase user_metadata, or the waitlist record.
//
// WHEN MAXX CHECKOUT SHIPS (docs/maxx-ai-one-subscription.md): a live MAXX
// Subscription row for the account unlocks here, as { unlocked: true } with a
// new `via`. That is why this is async although nothing below awaits yet: the
// callers already await it, so adding the database read changes no call site.
// The subscription kind is not added here; it arrives with the checkout.

import "server-only";
import { isAdminUser } from "@/lib/admin";

export type MaxAiAccess =
  | { unlocked: true; via: "ADMIN" }
  | { unlocked: false; reason: "UNAUTHENTICATED" | "NOT_SUBSCRIBED" };

export async function getMaxAiAccess(
  user: { isAdmin?: boolean | null; email?: string | null } | null
): Promise<MaxAiAccess> {
  if (!user) return { unlocked: false, reason: "UNAUTHENTICATED" };
  if (isAdminUser({ isAdmin: user.isAdmin ?? undefined, email: user.email ?? undefined })) {
    return { unlocked: true, via: "ADMIN" };
  }
  return { unlocked: false, reason: "NOT_SUBSCRIBED" };
}

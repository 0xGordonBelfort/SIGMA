// Subscribe — retired.
//
// The $18 access gate was removed (the app is free to enter), so this
// step no longer gates anyone. Kept as a redirect rather than deleted so
// any stale link or bookmark to /subscribe lands somewhere sensible
// instead of a dead billing wall: signed-in users go to the feed,
// anonymous users to login.

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sigma",
};

export default async function SubscribePage() {
  const user = await getCurrentUser();
  redirect(user ? "/feed" : "/login");
}

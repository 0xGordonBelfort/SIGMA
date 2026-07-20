// Profile layout preview — DEV-ONLY no-auth route (round 32), following
// the /foryou-preview convention. NOTE the route name: it must NOT start
// with "/profile" — the auth middleware protects that prefix with a plain
// startsWith match, which would 307 this preview to /login.
// /profile/[username] is auth-gated and
// needs DB rows, so this page mounts the REAL AppShell (stub viewer) with
// the REAL ProfileHeader + ProfileTabs on canned data — the exact
// composition the logged-in profile renders (shell top bar + defaults,
// two-tone palette, FullMainBleed carousel, banner-below-carousel order,
// Docking Station column) — so the round-32 profile polish is verifiable
// sessionless. A floating toggle flips owner ⇄ visitor so both action
// clusters (Edit vs DM/bell/follow) are screenshotable. Hard-404s outside
// `next dev`.
import { notFound } from "next/navigation";
import { ProfilePreviewClient } from "./ProfilePreviewClient";

export const metadata = {
  title: "Profile — Layout Preview",
};

export default function ProfilePreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <ProfilePreviewClient />;
}

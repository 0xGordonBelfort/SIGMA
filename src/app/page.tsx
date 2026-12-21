// The front door. Signed out: the new front screen (the astronaut, "Tokenized
// thesis markets built around every trade", Apple / Google / X and Continue
// with email). Signed in: straight on to ?next or Home, with nothing to agree
// to or sign (a returning session never sees this screen).
//
// The old landing page is retired. /login and /signup render this same
// screen (with their own parameters); see src/components/signin/.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { FrontScreen } from "@/components/signin/FrontScreen";
import {
  DEFAULT_NEXT,
  LINK_VIA,
  isLinkErrorCode,
  linkFallbackHref,
  readFrontMessage,
  readNext,
  readReferrer,
  type SigninSearchParams,
} from "@/components/signin/signinParams";

const TAGLINE = "Tokenized thesis markets built around every trade.";

export const metadata: Metadata = {
  title: "Sigma",
  description: TAGLINE,
  openGraph: { title: "Sigma", description: TAGLINE },
};

export default async function FrontPage({
  searchParams,
}: {
  searchParams: Promise<SigninSearchParams>;
}) {
  const sp = await searchParams;
  const next = readNext(sp);
  // An emailed link comes back to the site's root: sign-in names no return
  // address now, so Supabase uses this one. Finish it in /auth/callback,
  // marked via=link so a failure there goes to the email step; a link
  // Supabase refused goes to the email step for a code. Any other error (an
  // Apple, Google or X return that lost its state, say) keeps the front
  // screen and its message.
  const code = typeof sp.code === "string" ? sp.code : null;
  if (code) {
    const q = new URLSearchParams({ code, via: LINK_VIA });
    if (next !== DEFAULT_NEXT) q.set("next", next);
    const ref = readReferrer(sp);
    if (ref) q.set("ref", ref);
    redirect(`/auth/callback?${q.toString()}`);
  }
  if (isLinkErrorCode(sp.error_code)) {
    redirect(linkFallbackHref(next, readReferrer(sp)));
  }
  if (await getAuthUser()) redirect(next);
  return (
    <FrontScreen next={next} referrer={readReferrer(sp)} message={readFrontMessage(sp)} />
  );
}

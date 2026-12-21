// /signup: the same front screen as /. Referral links are /signup?ref=<code>
// (src/lib/appOrigin.ts), so ?ref= is carried through every sign-in path:
//   · email code: stored on the new account at creation (user_metadata
//     referrer, as the old password sign-up did);
//   · Apple, Google, X: through /auth/callback?ref=, which stores it the
//     same way when the account has none yet.
// (Sign-in emails carry a code, not a link, since 2026-12-21: the account is
// created, with the referral, when the code is sent.)
// Bootstrap attributes it from there. A signed-in visit goes on to ?next.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { FrontScreen } from "@/components/signin/FrontScreen";
import {
  readFrontMessage,
  readNext,
  readReferrer,
  type SigninSearchParams,
} from "@/components/signin/signinParams";

const TAGLINE = "Tokenized thesis markets built around every trade.";

export const metadata: Metadata = {
  title: "Join Sigma",
  description: TAGLINE,
  openGraph: { title: "Sigma", description: TAGLINE },
};

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<SigninSearchParams>;
}) {
  const sp = await searchParams;
  const next = readNext(sp);
  if (await getAuthUser()) redirect(next);
  return (
    <FrontScreen next={next} referrer={readReferrer(sp)} message={readFrontMessage(sp)} />
  );
}

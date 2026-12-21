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
  if (await getAuthUser()) redirect(next);
  return (
    <FrontScreen next={next} referrer={readReferrer(sp)} message={readFrontMessage(sp)} />
  );
}

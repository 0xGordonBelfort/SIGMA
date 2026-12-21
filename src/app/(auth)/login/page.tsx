// /login: the same front screen as /. Every "sign in" link in the app comes
// here (the (app) layout's bounce carries ?next=), and so do
// /auth/callback's failures (?error=auth_callback&reason=…).
//
// ?switch=1 ("sign in as someone else"): the middleware lets a signed-in
// account through for it, and the screen signs that session out on arrival
// before any button works. Any other signed-in visit goes on to ?next.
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
  title: "Sign in · Sigma",
  description: TAGLINE,
  openGraph: { title: "Sigma", description: TAGLINE },
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<SigninSearchParams>;
}) {
  const sp = await searchParams;
  const next = readNext(sp);
  const switchAccount = sp.switch === "1";
  if (!switchAccount && (await getAuthUser())) redirect(next);
  return (
    <FrontScreen
      next={next}
      referrer={readReferrer(sp)}
      message={readFrontMessage(sp)}
      switchAccount={switchAccount}
    />
  );
}

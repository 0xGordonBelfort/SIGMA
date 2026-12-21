// /consent: the one-time consent for signed-in accounts that have not agreed
// to the current version. Outside the (app) group on purpose: the (app)
// layout sends such accounts here, so this page must not run that layout's
// gate again.
//   signed out          → the front screen (with ?next kept)
//   already agreed      → ?next
//   otherwise           → the consent sheet, as a page
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthUser } from "@/lib/auth";
import { hasCurrentConsent } from "@/lib/consent-shared";
import { ConsentGate } from "@/components/signin/ConsentGate";
import { frontHref, readNext, type SigninSearchParams } from "@/components/signin/signinParams";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "What you are agreeing to · Sigma",
};

export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<SigninSearchParams>;
}) {
  const sp = await searchParams;
  const next = readNext(sp);
  const authUser = await getAuthUser();
  if (!authUser) redirect(frontHref(next, null));
  if (hasCurrentConsent(authUser.app_metadata)) redirect(next);
  return <ConsentGate next={next} />;
}

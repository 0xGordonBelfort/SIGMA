// /signin: the email and code steps (reached from the front screen's
// "Continue with email", after the consent sheet). The middleware sends a
// visitor who is already signed in on to ?next, as it does for /login.
import type { Metadata } from "next";
import { EmailCodeFlow } from "@/components/signin/EmailCodeFlow";
import {
  readLinkExpired,
  readNext,
  readReferrer,
  type SigninSearchParams,
} from "@/components/signin/signinParams";

export const metadata: Metadata = {
  title: "Continue with email · Sigma",
};

export default async function SigninPage({
  searchParams,
}: {
  searchParams: Promise<SigninSearchParams>;
}) {
  const sp = await searchParams;
  return (
    <EmailCodeFlow next={readNext(sp)} referrer={readReferrer(sp)} linkExpired={readLinkExpired(sp)} />
  );
}

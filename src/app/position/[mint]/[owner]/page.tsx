// /position/[mint]/[owner]: one holder's position in one token, as the card
// the phone token page shares (components/token/phone/PositionShare.tsx).
// "Copy link" there copies this address.
//
// Founder, 2026-12-23: "the shareable link for said PNL position ... All the
// button[s] and share li[nk]s should work as well."
//
// READABLE SIGNED OUT, on purpose: it is what a link pasted into a chat
// opens, and whoever opens it may have no account yet. It shows nothing the
// app does not already serve to anyone: the holders of a token and a
// wallet's trades in it are public reads (GET /api/launchpad/[mint]/holders,
// and /holders/[owner] beside it), and this page draws one row of them.
// It lives outside the (app) group for that reason, as /privacy does; the
// way on from it ("Open ... on Sigma") leads into the app, which asks for an
// account there.
//
// The address may carry how the sharer left the card: `usd=0` (dollars
// hidden), `marks=0` (trades not marked), and `ref` (their referral code,
// printed on the card and carried on to sign-up).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicPosition } from "@/components/token/phone/PublicPosition";
import { isEvmMintParam, isValidMintParam } from "@/lib/launchpad/mintParam";

export const metadata: Metadata = {
  title: "Position · Sigma",
  description: "A holder's position on Sigma.",
};

/** A Solana wallet: base58, 32 to 44 characters. */
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** A referral code or a handle: nothing else is printed on the card. */
const REF = /^[A-Za-z0-9_-]{1,40}$/;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function PositionPage({
  params,
  searchParams,
}: {
  params: Promise<{ mint: string; owner: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { mint, owner } = await params;
  // Holders are read for Solana launches only (the holders route says why).
  if (!isValidMintParam(mint) || isEvmMintParam(mint) || !WALLET.test(owner)) notFound();
  const sp = await searchParams;
  const ref = one(sp.ref);
  return (
    <PublicPosition
      mint={mint}
      owner={owner}
      usd={one(sp.usd) !== "0"}
      marks={one(sp.marks) !== "0"}
      refCode={ref && REF.test(ref) ? ref : null}
    />
  );
}

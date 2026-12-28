"use client";

// A token's own address on a phone (/trade-view-v2/<mint>, which Share sends, and the launch
// page's ?v2= and ?token=): the page its row in any list opens.
//
//   launched here     from the launch the address has read
//   from elsewhere    found by its address, as the search for a token to link finds it (LinkToken)

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import type { OpenTokenSemiOpts } from "@/components/dock/useOpenTokenSemi";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { EmptyList } from "@/components/ui/EmptyList";
import { PhoneWait } from "@/components/ui/PhoneWait";
import { useFound } from "./LinkToken";
import { tokenId, type FoundToken } from "./linkable";
import { ReadAgain } from "./TabParts";
import { usePhonePages } from "./usePhonePages";

export function TokenLinkPage({
  mint,
  launch = null,
  asking = false,
}: {
  mint: string;
  launch?: FakeSigmaLaunch | null;
  /** The launch is still being asked for. */
  asking?: boolean;
}) {
  const router = useRouter();
  const back = useCallback(() => {
    if (window.history.length > 1) router.back();
    else router.push("/feed");
  }, [router]);
  const { openToken, portal } = usePhonePages(undefined, back);
  // Once: the figures it was opened with are read again by the page itself.
  const opened = useRef(false);
  const open = useCallback(
    (it: FakeSigmaLaunch, opts?: OpenTokenSemiOpts) => {
      if (opened.current) return;
      opened.current = true;
      openToken(it, opts);
    },
    [openToken]
  );
  useEffect(() => {
    if (launch) open(launch);
  }, [launch, open]);
  return (
    <>
      <PhoneGround />
      {portal ?? (launch ? <PhoneWait /> : <Elsewhere mint={mint} asking={asking} onFound={open} onBack={back} />)}
    </>
  );
}

function Elsewhere({
  mint,
  asking,
  onFound,
  onBack,
}: {
  mint: string;
  asking: boolean;
  onFound: (launch: FakeSigmaLaunch, opts: OpenTokenSemiOpts) => void;
  onBack: () => void;
}) {
  const { found, waiting, failed, reload } = useFound(mint, false);
  const it = found.find(
    (f): f is FoundToken => "open" in f && tokenId({ chain: f.row.chain, address: f.row.tokenAddress }) === tokenId({ chain: f.row.chain, address: mint })
  );
  useEffect(() => {
    if (!it) return;
    const { launch, opts } = it.open();
    onFound(launch, opts);
  }, [it, onFound]);
  if (it || asking || waiting) return <PhoneWait />;
  if (failed) return <ReadAgain onAgain={reload} />;
  return <EmptyList words="Token not found" action={{ label: "Go back", onClick: onBack }} />;
}

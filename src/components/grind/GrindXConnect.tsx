"use client";

// GrindXConnect — how to take part, on the two Pre-launch surfaces that
// rank or describe a hashtag: the dock board (GrindLeaderboard) and the
// card's peek (GrindPeek). docs/pre-launch-marketing-2026-10-17.md §3.5a.
//
// WHY IT EXISTS. "Anyone tagging the hashtag can register and farm" (the
// founder's directive) is only true for someone who has CONNECTED X ON SIGMA:
// the grind pull banks every tagged post against the author's X id, but a
// score pays nothing until that id is bound to a Sigma account with a Solana
// wallet (X_AUTHORIZATION_SPEC §3, §6.6; the snapshot's planner skips a
// scorer with no wallet). Tagging alone registers nobody, so every place the
// tab says "tag #…" must also say that, and offer the control that does it
// (review:spec #9). Registering, user-facing, is connecting X; the on-chain
// step is the claim.
//
// ONE READ PER PAGE. A grid of pre-launch cards mounts one peek each, and
// /api/x/me is rate-limited per user — so the answer is fetched once,
// lazily (a peek asks only when opened), and shared by every instance.
//
// The connect itself is XConnectModal — the consent sheet the profile and
// the communities engagement board already use — so the copy the user
// agrees to is the same everywhere.
//
// "COUNTED" IS THE CHAIN'S WORD, NOT THE LINK'S (review fix, 2026-10-17). A
// connected X account with a Solana wallet used to read "Counted as @you"
// everywhere — including on a Whitelist the viewer is not on (the founder:
// "Whitelist — only dashboard-approved wallets participate"; the claim
// refuses MarketingNotWhitelisted), for a wallet the creator REMOVED in Open
// mode (MarketingMemberRemoved), and for the creator's own account (the
// founder set is never paid). It now says "Counted" only when the viewer's
// payout wallet is APPROVED on chain (Whitelist) or not REMOVED (Open), and
// never for the creator — read from the allocation's gate and the wallet's
// member account, the same two accounts the claim checks, in one RPC call
// per campaign, only once the control is shown.

import { useEffect, useState } from "react";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { XConnectModal } from "@/components/marketing/XConnectModal";
import { XLogo } from "@/components/marketing/XLogo";
import { noticeFor, type Notice } from "@/components/marketing/XConnectButton";
import { decodeAllocation, decodeGate, decodeMember } from "@/lib/marketing/onchain/encode";
import { allocationPda, gatePda, isMarketingProgramConfigured, memberPda } from "@/lib/marketing/pda";
import { marketingConnection } from "@/lib/marketing/client/send";
import type { MarketingGateMode, MarketingMemberStatus } from "@/lib/marketing/types";
import { cn } from "@/lib/utils";

/** The one sentence (§3.5a), verbatim wherever the tab says how to take part. */
export const CONNECT_X_TO_BE_COUNTED =
  "Connect X to be counted — tagging alone does not register you.";

/** A Whitelist campaign's rule, in place of the sentence above wherever the
 *  tab says how to take part (review fix, 2026-10-17): connecting X and
 *  posting still earn points (Whitelisted wallets earn by posting, §3.10
 *  #10), but only a wallet the creator approved is ever paid. */
export const WHITELIST_ONLY_APPROVED =
  "Only wallets the creator approves are paid — connecting X and posting earns points, but you must be on the creator's list.";

/** The creator's own line: the founder set is never paid from its own
 *  allocation (the program refuses allocation.founder; the poll drops every
 *  wallet of the creator). */
const CREATOR_NOT_PAID =
  "You created this campaign — your own wallets are never paid from it.";

/** The campaign a control speaks for. Every real Pre-launch surface passes
 *  it; without it (a surface with no campaign) the control never says
 *  "Counted". */
export type GrindXCampaign = {
  mint: string;
  mode: "OPEN" | "WHITELIST";
  /** The signed-in viewer launched this coin (lib/grind/preLaunch.ts). */
  viewerIsCreator?: boolean;
};

/** /api/x/me's answer, as this control needs it. Redeclared, not imported —
 *  the house rule that no client bundle reaches into a route module. */
type XState =
  | { kind: "signed-out" }
  | { kind: "unknown" }
  | {
      kind: "known";
      connected: boolean;
      handle: string | null;
      /** The wallet a snapshot leaf would pay this user on Solana. */
      wallet: string | null;
      /** False only when the deployment holds no X app credentials. */
      configured: boolean;
    };

let shared: { at: number; p: Promise<XState> } | null = null;
const SHARED_TTL_MS = 30_000;

/** The viewer's payout wallet's standing on one campaign, as the chain holds
 *  it. "unknown" = not readable (no program configured, no allocation on
 *  this cluster, an RPC failure) — the control then states the link and the
 *  rule, never "Counted". */
type Standing =
  | { kind: "unknown" }
  | { kind: "known"; founder: string; gateMode: MarketingGateMode; memberStatus: MarketingMemberStatus };

const standings = new Map<string, { at: number; p: Promise<Standing> }>();

/** The allocation, its gate and the wallet's member account in ONE call, read
 *  the way the program reads them (client/claim.ts readClaimState): a gate or
 *  member counts only when it is a launchpad account of THIS allocation (and
 *  wallet); anything else is absent — open, cleared. Shared per mint+wallet
 *  for the page, like the X read. */
function readStanding(mint: string, wallet: string): Promise<Standing> {
  const key = `${mint}:${wallet}`;
  const hit = standings.get(key);
  if (hit && Date.now() - hit.at < SHARED_TTL_MS) return hit.p;
  const p = (async (): Promise<Standing> => {
    if (!isMarketingProgramConfigured()) return { kind: "unknown" };
    const mintKey = new PublicKey(mint);
    const walletKey = new PublicKey(wallet);
    const allocation = allocationPda(mintKey);
    const [allocInfo, gateInfo, memberInfo] = await marketingConnection().getMultipleAccountsInfo(
      [allocation, gatePda(mintKey), memberPda(mintKey, walletKey)],
      "confirmed"
    );
    if (!allocInfo) return { kind: "unknown" };
    const alloc = decodeAllocation(allocInfo.data);
    if (!alloc) return { kind: "unknown" };
    const ours = (info: { owner: PublicKey } | null) => !!info && info.owner.equals(allocInfo.owner);
    const gate = gateInfo && ours(gateInfo) ? decodeGate(gateInfo.data) : null;
    const member = memberInfo && ours(memberInfo) ? decodeMember(memberInfo.data) : null;
    // Bytes that are ours but do not decode are a layout drift: unknown,
    // never a guess of "open" that could say Counted to a refused wallet.
    if ((gateInfo && ours(gateInfo) && !gate) || (memberInfo && ours(memberInfo) && !member)) {
      return { kind: "unknown" };
    }
    const allocKey = allocation.toBase58();
    return {
      kind: "known",
      founder: alloc.founder,
      gateMode: gate && gate.allocation === allocKey ? gate.mode : "OPEN",
      memberStatus:
        member && member.allocation === allocKey && member.wallet === wallet ? member.status : "CLEARED",
    };
  })().catch((): Standing => ({ kind: "unknown" }));
  standings.set(key, { at: Date.now(), p });
  return p;
}

function readXState(force = false): Promise<XState> {
  if (!force && shared && Date.now() - shared.at < SHARED_TTL_MS) return shared.p;
  const p = fetch("/api/x/me", { cache: "no-store" })
    .then(async (r): Promise<XState> => {
      if (r.status === 401) return { kind: "signed-out" };
      if (!r.ok) return { kind: "unknown" };
      const d = (await r.json()) as {
        connected?: unknown;
        handle?: unknown;
        wallet?: unknown;
        configured?: unknown;
      };
      return {
        kind: "known",
        connected: d.connected === true,
        handle: typeof d.handle === "string" ? d.handle : null,
        wallet: typeof d.wallet === "string" ? d.wallet : null,
        // Absent (an older server) stays true: never invent "not available".
        configured: d.configured !== false,
      };
    })
    // A failed read is "unknown", never "signed out" or "not connected" —
    // the line then states the rule and offers nothing it cannot back.
    .catch((): XState => ({ kind: "unknown" }));
  shared = { at: Date.now(), p };
  return p;
}

export function GrindXConnect({
  variant,
  active = true,
  campaign,
}: {
  /** "board": the dock board's footer row, which also shows the OAuth
   *  callback's ?x= result when the round trip started on this page.
   *  "peek": two lines inside the card's bubble. */
  variant: "board" | "peek";
  /** The peek passes its open state, so a grid of closed peeks asks nothing. */
  active?: boolean;
  /** The campaign this control speaks for — its mode decides the rule, and
   *  its mint is where the viewer's standing is read. */
  campaign?: GrindXCampaign;
}) {
  const [state, setState] = useState<XState | null>(null);
  const [standing, setStanding] = useState<{ key: string; s: Standing } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!active || state) return;
    let alive = true;
    void readXState().then((s) => {
      if (alive) setState(s);
    });
    return () => {
      alive = false;
    };
  }, [active, state]);

  // The callback lands back on the page the modal was opened from with
  // ?x=<result>. Only the board reads it (one reader per page — the peeks
  // would race each other for the same param), then strips it so a reload
  // does not replay it. history.replaceState, not router.replace: both host
  // pages are force-dynamic, and a navigation would re-run them on the server
  // for a URL cleanup (EngagementLeaderboardPanel's recipe).
  useEffect(() => {
    if (variant !== "board" || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("x");
    if (!code) return;
    const n = noticeFor(code, null, params.get("x_reason"));
    if (n) setNotice(n);
    params.delete("x");
    params.delete("x_reason");
    const qs = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    // The link just changed — the shared answer is stale.
    void readXState(true).then(setState);
  }, [variant]);

  const s = state;
  const connected = s?.kind === "known" && s.connected;
  const configured = s?.kind !== "known" || s.configured;
  const creator = campaign?.viewerIsCreator === true;

  // The viewer's payout wallet's standing on this campaign — asked only once
  // the control is shown, for a connected viewer with a wallet (nobody else
  // could be told "Counted"), and never for the creator.
  const wallet = s?.kind === "known" && s.connected ? s.wallet : null;
  const campaignMint = campaign?.mint ?? null;
  const standingKey = campaignMint && wallet && !creator ? `${campaignMint}:${wallet}` : null;
  const haveStanding = standing?.key === standingKey;
  useEffect(() => {
    if (!active || !standingKey || !campaignMint || !wallet || haveStanding) return;
    let alive = true;
    void readStanding(campaignMint, wallet).then((r) => {
      if (alive) setStanding({ key: standingKey, s: r });
    });
    return () => {
      alive = false;
    };
  }, [active, standingKey, campaignMint, wallet, haveStanding]);
  const chain = standing && standing.key === standingKey ? standing.s : null;

  // What the viewer's own state adds to the rule.
  const as = s?.kind === "known" && s.handle ? ` as @${s.handle}` : "";
  let status: React.ReactNode = null;
  if (creator) {
    status = <span>{CREATOR_NOT_PAID}</span>;
  } else if (s?.kind === "known" && s.connected) {
    if (!s.wallet) {
      // Connected but nothing to pay: the planner skips a scorer with no
      // Solana wallet, so say so rather than "counted".
      status = (
        <span className="text-amber-300">
          X connected{as} — add a Solana wallet to your account to be paid.
        </span>
      );
    } else if (chain?.kind === "known" && chain.founder === s.wallet) {
      // The payout wallet IS allocation.founder — refused on chain.
      status = <span>{CREATOR_NOT_PAID}</span>;
    } else if (chain?.kind === "known" && chain.memberStatus === "REMOVED") {
      status = (
        <span className="text-amber-300">
          X connected{as} — the creator removed this wallet, so it isn&apos;t paid from this campaign.
        </span>
      );
    } else if (
      chain?.kind === "known" &&
      (campaign?.mode === "WHITELIST" || chain.gateMode === "WHITELIST") &&
      chain.memberStatus !== "APPROVED"
    ) {
      // A whitelist pays only APPROVED wallets — on the founder's intent or
      // the chain's gate, whichever says whitelist (the poll publishes only
      // when the two agree, so either is enough to withhold "Counted").
      status = (
        <span className="text-amber-300">
          X connected{as} — you&apos;re not on the creator&apos;s list, so this wallet isn&apos;t paid.
        </span>
      );
    } else if (chain?.kind === "known") {
      status = <span className="text-green-300">Counted{as}.</span>;
    } else {
      // Not read yet, or unreadable: the link is a fact, being paid is not.
      status = <span>X connected{as}.</span>;
    }
  } else if (s?.kind === "known" && !s.configured) {
    status = <span>X linking isn&apos;t available on this deployment yet.</span>;
  }

  const control = creator ? null : s?.kind === "signed-out" ? (
      <Link
        href="/login"
        onClick={(e) => e.stopPropagation()}
        className={cn(CONTROL, "border-ink-600 bg-ink-800 text-white hover:border-green-400/50 hover:text-green-300")}
      >
        Sign in
      </Link>
    ) : s?.kind === "known" && !connected && configured ? (
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setModalOpen(true);
        }}
        className={cn(CONTROL, "border-green-400/50 bg-green-500/10 text-green-300 hover:bg-green-500/20")}
      >
        <XLogo size={11} /> Connect X
      </button>
    ) : null;

  return (
    <>
      {notice && variant === "board" && (
        <p
          role="alert"
          className={cn(
            "mb-2 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug",
            notice.tone === "error" ? "border-red-500/40 text-red-400" : "border-green-400/40 text-green-300"
          )}
        >
          {notice.text}
        </p>
      )}
      <span
        className={cn(
          "flex items-center gap-2",
          variant === "board" ? "text-[11px]" : "mt-2 text-[10.5px]"
        )}
        data-testid={`grind-x-connect-${variant}`}
      >
        <span className="min-w-0 flex-1 leading-snug text-[#8d968d]">
          {/* The rule, always, on the board — the Whitelist one for a
              whitelist. The peek's own fine print already carries it (Part
              E, 2026-10-17), so the peek adds only the viewer's state and the
              control — never the line twice. */}
          {variant === "board" ? (
            <span className="block">
              {campaign?.mode === "WHITELIST" ? WHITELIST_ONLY_APPROVED : CONNECT_X_TO_BE_COUNTED}
            </span>
          ) : null}
          {status ? <span className="block">{status}</span> : null}
        </span>
        {control}
      </span>
      <XConnectModal open={modalOpen} onClose={() => setModalOpen(false)} configured={configured} />
    </>
  );
}

const CONTROL =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold transition";

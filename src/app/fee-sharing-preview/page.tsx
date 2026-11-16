// /fee-sharing-preview — the fee sharing surfaces for ONE real mint, sessionless.
//
// Every surface fee sharing touches sits behind the (app) auth gate and a
// TokenLaunch row: the dashboard's share screen and Gold panel, the token
// page's rewards block and fees tab, the board row's fee popover. This route
// mounts those SAME components for a mint that exists on the cluster the dev
// server points at (`?mint=<base58>&ticker=<TICKER>`), with `preview` off, so
// every hook reads the chain exactly as it does on the real pages.
//
// WHAT STANDS IN FOR THE DATABASE ROW. The real pages take a handful of facts
// off TokenLaunch — the locked split, the Gold flag and hour, the Big Red
// flag, whether it graduated. Each of those is a mirror of chain state, so
// this route reads the originals once on the server (the launch's split
// record, its Gold config, its Big Red state, its market) and hands them down
// in the row's shape. Nothing is typed in and nothing is written anywhere.
// What only an indexer knows (price, market cap, 24h volume, holders) is 0
// here unless `?mcap=` / `?vol=` (USD) supply it.
//
// NO SESSION, SO NO WALLET. The creator-only controls render in their
// signed-out state; there is no way to tell a component "the viewer is the
// creator" without a signing wallet, and none is faked.
//
// Dev-only, like every other *-preview route: production 404s it.
import { notFound } from "next/navigation";
import { PublicKey } from "@solana/web3.js";
import { getConnection } from "@/lib/solanaConfig";
import { isEvmMintParam, isValidMintParam } from "@/lib/launchpad/mintParam";
import { readBigRedChainView, readLaunchSplit } from "@/lib/solana/programs";
import { readGoldConfig } from "@/lib/gold/read";
import { MAX_HOUR_UTC } from "@/lib/gold/encode";
import { FeeSharingPreview, type FeeSharingPreviewFacts } from "@/components/preview/FeeSharingPreview";

export const dynamic = "force-dynamic";

export const metadata = { title: "Fee sharing — Preview" };

type Query = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** A non-negative USD figure from the query string, or 0. */
function usd(v: string | undefined): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <div className="min-h-dvh bg-[#0e100e] px-6 py-8 font-sans text-white antialiased">
      <h1 className="text-[18px] font-extrabold">{title}</h1>
      <p className="mt-2 max-w-[720px] text-[13px] leading-relaxed text-[#8a938a]">{body}</p>
    </div>
  );
}

/** The facts the real pages read off the launch's row, from the chain. */
async function readFacts(mintStr: string, q: Query): Promise<FeeSharingPreviewFacts | string> {
  const mint = new PublicKey(mintStr);
  const connection = getConnection();
  const read = await readBigRedChainView(connection, mint);
  if (!read.ok) return `No readable launch for this mint on this cluster (${read.reason}).`;
  const [split, gold] = await Promise.all([readLaunchSplit(connection, mint), readGoldConfig(connection, mint)]);
  const { market, state } = read.view;
  // The row's rule (api/launchpad/metadata): `gold` is holders > 0, and the
  // hour is recorded only for such a launch.
  const goldOn = (split?.holdersBps ?? 0) > 0;
  const chainHour = gold && Number.isInteger(gold.hourUtc) && gold.hourUtc >= 0 && gold.hourUtc <= MAX_HOUR_UTC ? gold.hourUtc : null;
  return {
    mint: mintStr,
    ticker: (one(q.ticker) ?? "PREVIEW").replace(/[^A-Za-z0-9]/g, "").slice(0, 12) || "PREVIEW",
    creatorWallet: market.creator,
    graduated: market.status === "graduated",
    createdAtIso: new Date(Number(market.createdAt) * 1000).toISOString(),
    split: split ? { teamBps: split.teamBps, devBps: split.devBps, holdersBps: split.holdersBps } : null,
    gold: goldOn,
    goldHourUtc: goldOn ? chainHour : null,
    // The row's Big Red flag and split are synced FROM the chain after every
    // configure_big_red (POST /api/launchpad/[mint]/bigred); a handed-over
    // market stores a flag in that field, never a share.
    bigRedEnabled: state.enabled,
    bigRedBuybackBps: state.enabled && !state.handedOver ? state.buybackBps : null,
    marketCapUsd: usd(one(q.mcap)),
    volumeUsd24h: usd(one(q.vol)),
  };
}

export default async function FeeSharingPreviewPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (process.env.NODE_ENV !== "development") notFound();
  const q = await searchParams;
  const mint = one(q.mint);
  if (!mint) {
    return (
      <Message
        title="Fee sharing — Preview"
        body="Add ?mint=<a Solana launch on this cluster>&ticker=<TICKER>. Optional: &mcap= and &vol= (USD) for the figures only an indexer knows."
      />
    );
  }
  if (!isValidMintParam(mint) || isEvmMintParam(mint)) {
    return <Message title="Fee sharing — Preview" body="That is not a Solana mint. Fee sharing exists on the Solana venues only." />;
  }
  let facts: FeeSharingPreviewFacts | string;
  try {
    facts = await readFacts(mint, q);
  } catch (e) {
    facts = `The chain read failed: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (typeof facts === "string") return <Message title="Fee sharing — Preview" body={facts} />;
  return <FeeSharingPreview facts={facts} />;
}

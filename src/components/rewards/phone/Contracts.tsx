"use client";

// The contracts behind one launch: a row for each it really stands on, with its
// address to copy and its page on the chain's own explorer.
//
// Founder, 2026-12-25: "I see some thing about devnet not live and defer on evm
// chain work that's not true, and I wouldn't want to display that either way".
// So this list says what is there and nothing else: no network, no version, no
// word about what is or isn't out. A contract whose address the app does not
// know has no row.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { PublicKey } from "@solana/web3.js";
import { AlarmClock, ArrowUpRight, ChartLine, Check, Copy, Droplets, HandCoins, Megaphone, Repeat2, Split, Target } from "lucide-react";
import { copyText } from "@/components/token/phone/copyText";
import type { CreatorLaunchVM } from "@/lib/dashboard/types";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { useEvmBigRed } from "@/lib/evm/useEvmBigRed";
import { isFeeSharingProgramConfigured, sharingConfigPda } from "@/lib/feeSharing/pda";
import { useHandedOver } from "@/lib/feeSharing/useHandedOver";
import { goldVaultPda, isGoldProgramConfigured } from "@/lib/gold/pda";
import { splitFromFeatures, zeroCapGrantFromFeatures } from "@/lib/launchpad/badges";
import { DEX_PROGRAM_ID, deriveDexPool, isDexConfigured } from "@/lib/solana/dexPrograms";
import { SIGMA_PROGRAM_ID, deriveBigRedQuoteVault, deriveBigRedVault, deriveLaunchSplit, deriveMarketingVault, deriveSigmaMarket, isSigmaConfigured } from "@/lib/solana/programs";
import { EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import { cn } from "@/lib/utils";
import { CHAINS } from "@/lib/wallets/chains";
import { isZerocapProgramConfigured, zerocapGrantPda } from "@/lib/zerocap/pda";
import { isGold } from "./launch";
import { RocketMark } from "./marks";
import { LaunchArt } from "./parts";
import c from "./controls.module.css";
import s from "./rewards.module.css";

interface Contract {
  name: string;
  address: string;
  mark: ReactNode;
}

const TOKEN = "Token";

/** A sample launch is on no chain: its address, and those worked out from it,
 *  are made up here, the same ones every time. */
function madeUp(text: string): PublicKey {
  const bytes = new Uint8Array(32);
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i % text.length) ^ i, 16777619);
    bytes[i] = h >>> 24;
  }
  return new PublicKey(bytes);
}

/** The same on Robinhood Chain. Its last letters come first, since they are
 *  what tells a launch's own addresses apart. */
const madeUpOnRobinhood = (text: string) => `0x${Buffer.from(madeUp([...text].reverse().join("")).toBytes().slice(0, 20)).toString("hex")}`;

/** Everything this launch stands on, on Solana: its own accounts, then the two
 *  programs that keep them. */
function onSolana(l: CreatorLaunchVM, { handedOver, listed, demo }: { handedOver: boolean; listed: boolean; demo: boolean }): Contract[] {
  let mint: PublicKey;
  try {
    mint = demo ? madeUp(l.mint) : new PublicKey(l.mint);
  } catch {
    return [];
  }
  const launchpad = demo || isSigmaConfigured();
  const exchange = demo || isDexConfigured();
  const out: Contract[] = [];
  const add = (name: string, address: PublicKey, mark: ReactNode) => out.push({ name, address: address.toBase58(), mark });
  if (l.phase === "graduated") {
    if (exchange) add("Pool", deriveDexPool(mint)[0], <Droplets size={20} />);
  } else if (launchpad) add("Bonding curve", deriveSigmaMarket(mint)[0], <ChartLine size={20} />);
  if (launchpad) {
    if (l.bigRed.enabled) add("Big Red", (l.quoteAssetKey ? deriveBigRedQuoteVault : deriveBigRedVault)(mint)[0], <Target size={20} />);
    if (isGold(l) && (demo || isGoldProgramConfigured())) add("Golden hour", goldVaultPda(mint), <AlarmClock size={20} />);
    if (handedOver && isFeeSharingProgramConfigured()) add("Fee sharing", sharingConfigPda(mint), <Split size={19} />);
    else if (splitFromFeatures(l.features)) add("Fee split", deriveLaunchSplit(mint)[0], <Split size={19} />);
    if (zeroCapGrantFromFeatures(l.features) !== null && (demo || isZerocapProgramConfigured())) add("Zero Capital grant", zerocapGrantPda(mint), <HandCoins size={20} />);
    if (listed) add("Pre-launch", deriveMarketingVault(mint)[0], <Megaphone size={19} />);
    add("Sigma launchpad", isSigmaConfigured() ? SIGMA_PROGRAM_ID : madeUp("launchpad"), <RocketMark size={19} />);
  }
  if (exchange) add("Sigma exchange", isDexConfigured() ? DEX_PROGRAM_ID : madeUp("exchange"), <Repeat2 size={20} />);
  return out;
}

/** On Robinhood Chain the launchpad keeps the curve, and a token its own gold
 *  hour and split; Big Red and the pool are contracts of their own, which the
 *  launchpad names. */
function useOnRobinhood(l: CreatorLaunchVM, demo: boolean): Contract[] {
  const { read } = useEvmBigRed();
  const [found, setFound] = useState<{ vault: string; pool: string | null } | null>(null);
  const asks = l.chain === "robinhood" && l.bigRed.enabled && !demo;
  useEffect(() => {
    if (!asks) return;
    let alive = true;
    read(l.mint as `0x${string}`)
      .then((r) => {
        if (alive && r.available) setFound({ vault: r.view.vault, pool: r.view.pool ?? r.view.marketPool });
      })
      .catch(() => {
        // No answer: no row.
      });
    return () => {
      alive = false;
    };
  }, [asks, l.mint, read]);
  const launchpad = launchpadAddress() ?? (demo ? madeUpOnRobinhood("launchpad") : null);
  if (demo) {
    return [
      ...(l.phase === "graduated" ? [{ name: "Pool", address: madeUpOnRobinhood(`${l.mint} pool`), mark: <Droplets size={20} /> }] : []),
      ...(l.bigRed.enabled ? [{ name: "Big Red", address: madeUpOnRobinhood(`${l.mint} pot`), mark: <Target size={20} /> }] : []),
      ...(launchpad ? [{ name: "Sigma launchpad", address: launchpad, mark: <RocketMark size={19} /> }] : []),
    ];
  }
  return [
    ...(found?.pool ? [{ name: "Pool", address: found.pool, mark: <Droplets size={20} /> }] : []),
    ...(found ? [{ name: "Big Red", address: found.vault, mark: <Target size={20} /> }] : []),
    ...(launchpad ? [{ name: "Sigma launchpad", address: launchpad, mark: <RocketMark size={19} /> }] : []),
  ];
}

const explorer = (chain: CreatorLaunchVM["chain"], address: string) =>
  chain === "solana"
    ? `https://explorer.solana.com/address/${encodeURIComponent(address)}${EXPLORER_CLUSTER_PARAM}`
    : `${CHAINS.robinhood.explorerTxUrl.replace(/\/tx\/$/, "")}/address/${encodeURIComponent(address)}`;

function Row({ contract, chain, page }: { contract: Contract; chain: CreatorLaunchVM["chain"]; page: boolean }) {
  const { name, address, mark } = contract;
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1_600);
    return () => window.clearTimeout(id);
  }, [copied]);
  return (
    <div className={s.sheetRow}>
      {name === TOKEN ? mark : <span className={s.sheetMark}>{mark}</span>}
      <span className={s.sheetWords}>
        <span className={cn(s.sheetName, "block")}>{name}</span>
        <span className={cn(s.sheetUnder, "block tabular-nums")}>
          {address.slice(0, address.startsWith("0x") ? 6 : 4)}…{address.slice(-4)}
        </span>
      </span>
      <button type="button" className={cn(c.icon, copied && c.iconDone)} aria-label={copied ? "Copied" : `Copy the ${name} address`} onClick={() => void copyText(address).then(setCopied)}>
        {copied ? <Check size={17} strokeWidth={2.6} aria-hidden="true" /> : <Copy size={16} strokeWidth={2.2} aria-hidden="true" />}
      </button>
      {page ? (
        <a className={c.icon} href={explorer(chain, address)} target="_blank" rel="noreferrer" aria-label={`${name} on the explorer`}>
          <ArrowUpRight size={18} strokeWidth={2.2} aria-hidden="true" />
        </a>
      ) : null}
    </div>
  );
}

export function ContractsBody({ launch, demo, listed }: { launch: CreatorLaunchVM; demo: boolean; listed: boolean }) {
  const handedOver = useHandedOver(launch.chain === "solana" && !demo ? launch.mint : null);
  const solana = useMemo(() => (launch.chain === "solana" ? onSolana(launch, { handedOver, listed, demo }) : []), [launch, handedOver, listed, demo]);
  const robinhood = useOnRobinhood(launch, demo);
  const token: Contract = { name: TOKEN, address: demo && launch.chain === "robinhood" ? madeUpOnRobinhood(launch.mint) : launch.mint, mark: <LaunchArt launch={launch} size={42} plate={17} /> };
  return (
    <div>
      {[token, ...(launch.chain === "solana" ? solana : robinhood)].map((k) => (
        // A sample launch is on no chain, so it has no page to open.
        <Row key={k.name} contract={k} chain={launch.chain} page={!demo} />
      ))}
    </div>
  );
}

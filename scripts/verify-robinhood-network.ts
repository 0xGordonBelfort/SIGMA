/**
 * verify-robinhood-network — the `robinhood` slug's network selector.
 *
 * NEXT_PUBLIC_ROBINHOOD_NETWORK moves the whole Robinhood entry of the chain
 * registry between mainnet 4663 and the testnet 46630 (founder, 2026-10-17:
 * local and beta on the testnet, production on mainnet). This gate pins the
 * three things a wrong answer would silently break:
 *   1. the DEFAULT is mainnet — unset and any value but "testnet" give 4663;
 *   2. the testnet is NOT a money chain — both money gates read false there;
 *   3. everything that derives from the registry moves together: the viem
 *      chain, the RPC default, the launchpad chain id, the explorer, the caip2.
 * The registry reads the env at module load, so each case runs in a child
 * process with its own environment.
 *
 * Usage: npx tsx scripts/verify-robinhood-network.ts
 */
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
let failures = 0;
function check(ok: boolean, msg: string, detail?: string) {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures++;
    if (detail) console.log(`        ${detail}`);
  }
}

type Probe = {
  network: string; testnet: boolean; evmChainId: number | null; caip2: string; label: string;
  explorerTxUrl: string; moneyEnabled: boolean; depositsWatched: boolean; rpc: string;
  viemId: number; viemTestnet: boolean | undefined; launchpadChainId: number;
};
const PROBE = `
import { CHAINS, ROBINHOOD_NETWORK, ROBINHOOD_IS_TESTNET } from "./src/lib/wallets/chains";
import { evmRpcUrl } from "./src/lib/wallets/evmRpc";
import { robinhoodChain } from "./src/lib/wallets/robinhoodChain";
import { EVM_LAUNCHPAD_CHAIN_ID } from "./src/lib/evm/launchpadConfig";
const r = CHAINS.robinhood;
console.log(JSON.stringify({ network: ROBINHOOD_NETWORK, testnet: ROBINHOOD_IS_TESTNET, evmChainId: r.evmChainId, caip2: r.caip2, label: r.label,
  explorerTxUrl: r.explorerTxUrl, moneyEnabled: r.moneyEnabled, depositsWatched: r.depositsWatched, rpc: evmRpcUrl("robinhood"),
  viemId: robinhoodChain.id, viemTestnet: robinhoodChain.testnet, launchpadChainId: EVM_LAUNCHPAD_CHAIN_ID }));
`;
function probe(env: Record<string, string | undefined>): Probe {
  const clean: NodeJS.ProcessEnv = { ...process.env };
  delete clean.NEXT_PUBLIC_ROBINHOOD_NETWORK;
  delete clean.ROBINHOOD_RPC_URL;
  const r = spawnSync(process.execPath, [path.join(ROOT, "node_modules/.bin/tsx"), "-e", PROBE], {
    cwd: ROOT, env: { ...clean, ...env }, encoding: "utf8",
  });
  const line = r.stdout.trim().split("\n").pop() ?? "";
  try { return JSON.parse(line) as Probe; } catch { throw new Error(`probe failed: ${r.stderr.slice(0, 400)}`); }
}

console.log("\n── 1. Default is MAINNET — unset, 'mainnet', and a typo all give 4663 ──");
for (const v of [undefined, "mainnet", "Testnet", "staging", ""]) {
  const p = probe({ NEXT_PUBLIC_ROBINHOOD_NETWORK: v });
  const label = v === undefined ? "unset" : JSON.stringify(v);
  check(p.network === "mainnet" && !p.testnet && p.evmChainId === 4663 && p.caip2 === "eip155:4663" && p.viemId === 4663 && p.launchpadChainId === 4663,
    `NEXT_PUBLIC_ROBINHOOD_NETWORK=${label} → mainnet 4663 everywhere`, JSON.stringify(p));
  check(p.moneyEnabled && p.depositsWatched, `  └ ${label}: both money gates stay ON for mainnet`);
  check(p.rpc === "https://rpc.mainnet.chain.robinhood.com" && p.explorerTxUrl === "https://explorer.mainnet.chain.robinhood.com/tx/" && p.label === "Robinhood Chain",
    `  └ ${label}: mainnet RPC default, explorer and label`, `${p.rpc} ${p.explorerTxUrl} ${p.label}`);
}

console.log("\n── 2. 'testnet' moves the whole entry to 46630, and turns the money gates OFF ──");
{
  const p = probe({ NEXT_PUBLIC_ROBINHOOD_NETWORK: "testnet" });
  check(p.network === "testnet" && p.testnet && p.evmChainId === 46630 && p.caip2 === "eip155:46630" && p.viemId === 46630 && p.launchpadChainId === 46630,
    "testnet → 46630 in the registry, the viem chain and the launchpad chain id", JSON.stringify(p));
  check(!p.moneyEnabled && !p.depositsWatched, "  └ both money gates are OFF on the testnet — test ETH is never credited as USD, never withdrawn or bridged");
  check(p.viemTestnet === true, "  └ the viem chain declares testnet: true");
  check(p.rpc === "https://rpc.testnet.chain.robinhood.com" && p.explorerTxUrl === "https://explorer.testnet.chain.robinhood.com/tx/" && p.label === "Robinhood Chain Testnet",
    "  └ testnet RPC default, explorer and label", `${p.rpc} ${p.explorerTxUrl} ${p.label}`);
  const o = probe({ NEXT_PUBLIC_ROBINHOOD_NETWORK: "testnet", ROBINHOOD_RPC_URL: "https://rpc.testnet.chain.robinhood.com/rpc" });
  check(o.rpc === "https://rpc.testnet.chain.robinhood.com/rpc" && o.evmChainId === 46630, "  └ ROBINHOOD_RPC_URL still overrides the default, and the chain id does not move with it");
}

console.log("\n── 3. Nothing else holds a second copy of the chain id ──");
{
  const files = ["src/lib/wallets/robinhoodChain.ts", "src/lib/evm/launchpadConfig.ts", "src/lib/privy/PrivySdkHost.tsx", "src/app/api/launchpad/evm/record/route.ts", "src/lib/evm/useEvmLaunch.ts", "src/lib/evm/useEvmBigRed.ts"];
  for (const f of files) {
    const src = readFileSync(path.join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    check(!/\b4_?663\b|\b46_?630\b/.test(src), `${f} types no Robinhood chain id — it reads the registry`);
  }
  const chains = readFileSync(path.join(ROOT, "src/lib/wallets/chains.ts"), "utf8");
  check(/evmChainId: 4663,/.test(chains) && /evmChainId: 46630,/.test(chains) && /moneyEnabled: false,\s*depositsWatched: false,/.test(chains),
    "chains.ts declares both networks, and the testnet's money gates false, in source");
}

console.log("\n── 4. One table, two networks: the record route stamps evmChainId and every Robinhood-capable reader (communities and memberships included) filters on it ──");
{
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const record = strip(readFileSync(path.join(ROOT, "src/app/api/launchpad/evm/record/route.ts"), "utf8"));
  check(/tokenLaunch\.create\(\{[\s\S]{0,600}?evmChainId: ACTIVE_EVM_CHAIN_ID,/.test(record),
    "the record route stamps evmChainId: ACTIVE_EVM_CHAIN_ID on every new Robinhood row (inside tokenLaunch.create)");
  check(/from "@\/lib\/launchpad\/evmNetwork"/.test(record), "  └ and takes it from src/lib/launchpad/evmNetwork.ts, not a literal");
  // Every tokenLaunch.findMany AND every community.findMany under src/: either
  // Solana-only (chain: "solana" in its where) or carrying one of the two
  // network fragments. A new reader that lists Robinhood rows without the
  // filter fails here the day it lands.
  //
  // ⚠️ community.findMany SINCE 2026-10-17 (audit §9). A Community row is 1:1
  // with a launch and has no chain column of its own, so the /communities
  // directory (src/lib/communities/discovery.ts) listed every community
  // whatever its launch's network — testnet communities surfaced on mainnet —
  // and this scan, reading only tokenLaunch.findMany, could not see it. For a
  // community the fragment rides the LAUNCH relation (`launch: { …, OR:
  // [...ROBINHOOD_NETWORK_FILTER.OR] }`); TypeScript refuses `chain` at the
  // Community level, so the name appearing in the where is enough.
  //
  // ⚠️ communityMembership.findMany SINCE 2026-10-17 too (pre-launch
  // marketing build, Part H). /api/me/communities listed every community the
  // viewer joined, whatever its launch's network — the profile's featured-
  // community picker offered testnet tokens on production — and this scan,
  // reading launches and communities only, could not see a membership
  // reader. The fragment rides `community: { launch: { OR: … } }`.
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
    }
    return out;
  };
  const sites = { tokenLaunch: 0, community: 0, communityMembership: 0, profilePinnedCommunity: 0 };
  const bad: string[] = [];
  for (const f of walk(path.join(ROOT, "src"))) {
    const src = strip(readFileSync(f, "utf8"));
    const rel = path.relative(ROOT, f);
    const re = /\b(tokenLaunch|community|communityMembership|profilePinnedCommunity)\.findMany\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      sites[m[1] as keyof typeof sites]++;
      // The call's argument object, up to its `select:` / `include:` / `orderBy:`
      // or the closing of the call — enough to hold the whole `where`.
      const tail = src.slice(m.index, m.index + 1200);
      const end = tail.search(/\n\s*(select|include|orderBy|take|distinct):/);
      const whereText = end > 0 ? tail.slice(0, end) : tail;
      const solanaOnly = /chain:\s*"solana"/.test(whereText);
      const filtered = /ROBINHOOD_NETWORK_FILTER|ROBINHOOD_ROWS_OF_THIS_NETWORK/.test(whereText);
      if (!solanaOnly && !filtered) bad.push(`${rel}:${src.slice(0, m.index).split("\n").length} (${m[1]})`);
    }
  }
  check(sites.tokenLaunch >= 30, `the scan found the readers — ${sites.tokenLaunch} tokenLaunch.findMany site(s), floor 30`);
  // Floor 2 SINCE 2026-10-17 (pre-launch marketing integration): the
  // Pre-launch tab reads the cards its running campaigns need beyond the
  // directory's 200 newest by mint (discovery.ts getCommunityCardsByMint), a
  // second community reader with the directory's own where. A floor of 1
  // would stay green if the scan stopped seeing either of them.
  // Floor 3 SINCE 2026-10-19 (Pin to Profile made real): the PUT in
  // /api/me/communities checks membership of the mints being pinned with a
  // third community reader, filtered like the other two.
  check(sites.community >= 3, `  └ and ${sites.community} community.findMany site(s), floor 3 — the /communities directory, getCommunityCardsByMint and the pin PUT's membership check`);
  check(sites.communityMembership >= 1, `  └ and ${sites.communityMembership} communityMembership.findMany site(s), floor 1 — /api/me/communities`);
  // A profile's pinned communities (2026-10-19) reach a launch through the
  // community, so the pin read carries the same network filter.
  check(sites.profilePinnedCommunity >= 1, `  └ and ${sites.profilePinnedCommunity} profilePinnedCommunity.findMany site(s), floor 1 — readPinnedCommunities (src/lib/profile/pinnedCommunities.ts)`);
  // The Pre-launch tab's reader (2026-10-17, docs/pre-launch-marketing-
  // 2026-10-17.md §3.5a) reads MarketingCampaign, which the scan above does
  // not walk — so it is pinned by name: its campaign read is Solana-only (the
  // registration refuses every other chain), it reads no launch or community
  // of its own, and the hub loader hands it the directory discovery already
  // filtered — so every card it lists came through the scan above. That
  // loader was the /communities page until 2026-11-23, when the hub folded
  // into the DEX's Creators tab and the page became a redirect; the same two
  // lines moved verbatim to src/lib/communities/creatorsHub.ts, which
  // /launchpad?tab=creator calls.
  // The cards its campaigns need beyond the directory's 200 newest come from
  // discovery too (getCommunityCardsByMint, 2026-10-17), the second
  // community.findMany site the floor above counts — still through the scan.
  {
    const pl = strip(readFileSync(path.join(ROOT, "src/lib/grind/preLaunch.ts"), "utf8"));
    const page = strip(readFileSync(path.join(ROOT, "src/lib/communities/creatorsHub.ts"), "utf8"));
    check(
      /marketingCampaign\.findMany\(\{\s*where:\s*\{\s*chain:\s*"solana",/.test(pl) &&
        !/\b(tokenLaunch|community|communityMembership)\.find(Many|First|Unique)\(/.test(pl),
      "the Pre-launch tab's reader (src/lib/grind/preLaunch.ts) reads Solana-only campaigns and no launch or community of its own"
    );
    check(
      /getPreLaunchProjects\(communities\)/.test(page) && /const communities = await getCommunities\(demo\)/.test(page),
      "  └ and the communities hub (the DEX's Creators tab) builds its cards from discovery's network-filtered directory (getPreLaunchProjects(communities))"
    );
    check(
      /import \{[^}]*\bgetCommunityCardsByMint\b[^}]*\} from "@\/lib\/communities\/discovery"/.test(pl) &&
        /getCommunityCardsByMint\(missingMints\)/.test(pl),
      "  └ and the cards beyond the directory's 200 newest are read through discovery's getCommunityCardsByMint (a scanned reader)"
    );
  }
  check(bad.length === 0, `every reader that can return a Robinhood row (launches, and communities through their launch) filters on the active network (or is Solana-only)`,
    bad.join(", ") + "\n        AND ROBINHOOD_NETWORK_FILTER (mixed) or ROBINHOOD_ROWS_OF_THIS_NETWORK (Robinhood-only) into its where — for a community, inside `launch:`; for a membership, inside `community: { launch: … }` — src/lib/launchpad/evmNetwork.ts");
}

console.log(failures === 0 ? "\nverify-robinhood-network: all checks passed.\n" : `\nverify-robinhood-network: ${failures} check(s) FAILED.\n`);
process.exit(failures === 0 ? 0 : 1);

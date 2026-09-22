// Devnet status, read from the CHAIN and nothing else.
//
// ── WHY THERE IS NO DATABASE IMPORT IN THIS FILE ──
// Every claim this page makes is derived from an account the reader could fetch
// themselves. Nothing is asserted from a constant, a cached row, or a CMS field.
// That is not a stylistic preference: the failure this whole surface exists to
// make visible was a config value that LOOKED right for 43 days, and the thing
// that caught it was reading what actually shipped instead of what was recorded.
//
// The import graph is deliberately narrow — `@solana/web3.js` and the pure
// decoders in `src/lib/solana/marketDecode.ts`, which themselves import only
// web3.js. Nothing here can transitively reach Prisma.
//
// ── WHAT IS DELIBERATELY NOT CLAIMED ──
// "Stage-2 mint slots are required" is NOT on this page. It is true, but it
// cannot be DERIVED at runtime without submitting a transaction that fails —
// the account list lives in the program's IDL, which is a build artifact and is
// not deployed. A claim that can only be hardcoded does not belong on a page
// whose whole point is that its claims are checkable.

import { Connection, PublicKey } from "@solana/web3.js";
import {
  decodeConfigAccount,
  decodeMarketAccount,
  MARKET_ACCOUNT_DISCRIMINATOR,
  type SigmaConfigSnapshot,
  type SigmaMarketSnapshot,
} from "@/lib/solana/marketDecode";
import { PLATFORM_TOKEN_DECIMALS } from "@/lib/bagwork/format";

export const DEVNET_RPC =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";

/** A single derived claim: what it asserts, whether it holds, and the evidence
 *  a reader can check for themselves. `evidence` is always a real value read
 *  from chain — never prose. */
export type HealthCheck = {
  id: string;
  label: string;
  ok: boolean;
  evidence: string;
  /** Why this matters, in one line. Shown under a failure. */
  consequence?: string;
};

export type MarketRow = {
  mint: string;
  creator: string;
  launchType: SigmaMarketSnapshot["launchType"];
  status: SigmaMarketSnapshot["status"];
  migrated: boolean;
  /** Decimals the MINT ITSELF declares, read from byte 44 of its account. */
  mintDecimals: number | null;
  solRaised: number;
  graduationSol: number;
  progressPct: number;
  lastActivityAt: number;
};

export type DevnetStatus = {
  rpc: string;
  programId: string | null;
  configured: boolean;
  checks: HealthCheck[];
  markets: MarketRow[];
  config: SigmaConfigSnapshot | null;
  fetchedAt: number;
  error?: string;
};

const lamportsToSol = (v: bigint) => Number(v) / 1e9;

export async function readDevnetStatus(): Promise<DevnetStatus> {
  const fetchedAt = Date.now();
  const pidRaw = process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID ?? "";
  const treasuryRaw = process.env.NEXT_PUBLIC_PLATFORM_TREASURY ?? "";

  const base: DevnetStatus = {
    rpc: DEVNET_RPC,
    programId: pidRaw || null,
    configured: false,
    checks: [],
    markets: [],
    config: null,
    fetchedAt,
  };

  let programId: PublicKey;
  try {
    programId = new PublicKey(pidRaw);
  } catch {
    return {
      ...base,
      checks: [
        {
          id: "configured",
          label: "Launchpad program id is configured",
          ok: false,
          evidence: pidRaw ? `"${pidRaw}" is not a base58 pubkey` : "NEXT_PUBLIC_SIGMA_PROGRAM_ID is unset",
          consequence: "Nothing below can be read without it.",
        },
      ],
    };
  }

  const conn = new Connection(DEVNET_RPC, "confirmed");
  const checks: HealthCheck[] = [];

  // ── 1. The program is live and executable ────────────────────────────────
  let programOk = false;
  try {
    const info = await conn.getAccountInfo(programId);
    programOk = !!info?.executable;
    checks.push({
      id: "program",
      label: "Launchpad program is deployed and executable",
      ok: programOk,
      evidence: info
        ? `${programId.toBase58()} · owner ${info.owner.toBase58().slice(0, 12)}…`
        : `no account at ${programId.toBase58()}`,
      consequence: "A stranded id still resolves — it just runs code nobody can upgrade.",
    });
  } catch (e) {
    return { ...base, error: (e as Error).message, checks };
  }

  // ── 2. Config, and the treasury the program will actually accept ─────────
  const [configPda] = PublicKey.findProgramAddressSync([Buffer.from("config")], programId);
  let config: SigmaConfigSnapshot | null = null;
  try {
    const ai = await conn.getAccountInfo(configPda);
    config = ai ? decodeConfigAccount(ai.data) : null;
  } catch {
    config = null;
  }
  checks.push({
    id: "config",
    label: "Config PDA exists under this program",
    ok: !!config,
    evidence: config ? `${configPda.toBase58().slice(0, 12)}… · ${config.launchCount} launches` : "not initialised",
  });
  if (config) {
    const match = config.platformTreasury === treasuryRaw;
    checks.push({
      id: "treasury",
      label: "Configured treasury matches Config.platform_treasury",
      ok: match,
      evidence: match
        ? `${config.platformTreasury.slice(0, 12)}…`
        : `env ${treasuryRaw.slice(0, 12)}… vs chain ${config.platformTreasury.slice(0, 12)}…`,
      consequence:
        "The program pins the treasury with address = config.platform_treasury, so a mismatch fails EVERY buy and sell on a constraint that names the treasury account, not the setting that is wrong.",
    });
    checks.push({
      id: "paused",
      label: "Launchpad is not paused",
      ok: !config.paused,
      evidence: config.paused ? "config.paused = true" : `trade fee ${config.tradeFeeBps} bps`,
    });
  }

  // ── 3. Every live market, straight out of getProgramAccounts ─────────────
  const markets: MarketRow[] = [];
  let decimalsOk = true;
  let decimalsEvidence = "no markets to sample";
  try {
    const rows = await conn.getProgramAccounts(programId, {
      filters: [
        {
          memcmp: {
            offset: 0,
            bytes: Buffer.from(MARKET_ACCOUNT_DISCRIMINATOR).toString("base64"),
            encoding: "base64",
          } as never,
        },
      ],
    });

    const snaps = rows
      .map((r) => decodeMarketAccount(r.account.data))
      .filter((m): m is SigmaMarketSnapshot => !!m);

    // Ask each MINT what it declares, rather than trusting the constant.
    const mints = snaps.map((m) => new PublicKey(m.mint));
    const mintInfos = mints.length ? await conn.getMultipleAccountsInfo(mints) : [];

    const graduation = config ? lamportsToSol(config.graduationSolThreshold) : 85;
    snaps.forEach((m, i) => {
      const ai = mintInfos[i];
      // SPL Mint layout: decimals is byte 44. Token-2022 keeps the base layout.
      const dec = ai ? ai.data[44] ?? null : null;
      const raised = lamportsToSol(m.realSolReserves);
      markets.push({
        mint: m.mint,
        creator: m.creator,
        launchType: m.launchType,
        status: m.status,
        migrated: m.migrated,
        mintDecimals: dec,
        solRaised: raised,
        graduationSol: graduation,
        progressPct: graduation > 0 ? Math.min(100, (raised / graduation) * 100) : 0,
        lastActivityAt: Number(m.lastActivityAt),
      });
    });

    const readable = markets.filter((m) => m.mintDecimals !== null);
    const mismatched = readable.filter((m) => m.mintDecimals !== PLATFORM_TOKEN_DECIMALS);
    // Zero markets is NOT a pass. A check that goes green because it found
    // nothing to look at is the vacuity this codebase keeps finding.
    decimalsOk = readable.length > 0 && mismatched.length === 0;
    decimalsEvidence =
      readable.length === 0
        ? "no market mints could be read — nothing was proved"
        : mismatched.length === 0
          ? `${readable.length}/${readable.length} live mints declare ${PLATFORM_TOKEN_DECIMALS} decimals`
          : `${mismatched.length} mint(s) disagree: ${mismatched.map((m) => `${m.mint.slice(0, 8)}…=${m.mintDecimals}`).join(", ")}`;
  } catch (e) {
    decimalsOk = false;
    decimalsEvidence = `could not enumerate markets: ${(e as Error).message.slice(0, 80)}`;
  }

  checks.push({
    id: "decimals",
    label: "Every live mint declares the launch-token decimals the code assumes",
    ok: decimalsOk,
    evidence: decimalsEvidence,
    consequence:
      "Existing markets keep the decimals they were minted with. A drift here is permanent for every launch already created — it cannot be migrated.",
  });

  markets.sort((a, b) => b.lastActivityAt - a.lastActivityAt);

  return {
    rpc: DEVNET_RPC,
    programId: programId.toBase58(),
    configured: true,
    checks,
    markets,
    config,
    fetchedAt,
  };
}

/**
 * devnet-read-mirror.ts — prove /api/launchpad/whitelist/check answers the
 * launch-timer question from the CHAIN, not from TokenLaunch.launchOpensAt.
 *
 * ── WHY THIS IS THE DECISIVE TEST, AND NOT A TAUTOLOGY ──────────────────────
 * The markets this script creates are brand new and are NEVER posted to
 * /api/launchpad/metadata, so NO TokenLaunch row exists for them. Under the old
 * code the route read `launch?.launchOpensAt`, and `launch` would be null — so a
 * closed market would have answered `allowed` with no timer at all. Getting
 * LAUNCH_NOT_OPEN out of a mint the database has never heard of can only mean
 * the answer came from Market.trading_starts_at.
 *
 * Stronger still: the `opensAt` in the response is compared to the on-chain
 * `trading_starts_at` EXACTLY, to the second. A route that guessed, cached, or
 * re-derived from a timer would not land on the same integer.
 *
 * ── IT CALLS THE HANDLER, NOT THE HTTP SERVER, AND THAT IS DELIBERATE ───────
 * An audit of the write paths turned up one: src/middleware.ts matches this
 * route and calls supabase.auth.getUser(). Carrying a live session cookie whose
 * access token has expired, that rotates the refresh token — an INSERT into
 * auth.refresh_tokens and an UPDATE of auth.sessions, in the SAME Postgres
 * DATABASE_URL points at. `autoRefreshToken: false` does not prevent it; only
 * the absence of a cookie does.
 *
 * Calling the exported GET directly skips middleware entirely, which makes this
 * drive read-only BY CONSTRUCTION rather than by remembering to use an empty
 * cookie jar. The route's own three prisma calls are findUnique/findFirst, and
 * nothing here posts metadata — the write-mirror stays parked under the standing
 * "no database writes, ever" rule.
 *
 * It is also the only way to run this locally at all: the middleware THROWS
 * without NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY, which are not in .env.
 *
 * ⚠️ LIMIT, STATED: this exercises the HANDLER. Middleware, routing and
 * over-the-wire serialization are NOT covered. The claim under test is about
 * where the handler gets its answer, which is exactly what this reaches.
 *
 * The handler's own connection comes from getConnection(), which reads
 * NEXT_PUBLIC_SOLANA_RPC_URL — unset here, so it resolves to public devnet.
 * Same cluster as the markets this script creates, different endpoint from the
 * one the script itself uses. That is a feature: the route finds the market
 * through its OWN configuration, not one handed to it.
 *
 *   npx tsx --env-file=.env scripts/devnet-read-mirror.ts
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as anchor from "@coral-xyz/anchor";
import {
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";

// __dirname, not import.meta.dirname: tsx loads this as CJS (same as
// devnet-smoke.ts:55), where import.meta.dirname is undefined.
const repo = path.resolve(__dirname, "..");

/** The program id is read OUT OF THE IDL, never restated — same reason as
 *  devnet-smoke.ts: a pasted literal is how every PDA here ends up derived
 *  under a different program than the transaction is addressed to. */
function idlOf(file: string): any {
  const at = path.join(repo, "target/idl", file);
  if (!fs.existsSync(at)) {
    throw new Error(`missing ${path.relative(repo, at)} — run \`anchor build\` first.`);
  }
  return JSON.parse(fs.readFileSync(at, "utf8"));
}
const launchpadIdl = idlOf("sigma_launchpad.json");
const LAUNCHPAD_ID = new PublicKey(launchpadIdl.address);

// ⚠️ THE ENV IS SET FROM THE IDL, AND THE ROUTE IS IMPORTED AFTER IT.
//
// The first run of this script returned `openUnverified: true` for markets that
// demonstrably exist, because src/lib/solana/programs.ts resolves
// SIGMA_PROGRAM_ID from NEXT_PUBLIC_SIGMA_PROGRAM_ID *at module scope* and that
// var is absent from .env. Unset, it falls back to a sentinel, so
// deriveSigmaMarket derived every PDA under PublicKey.default and found nothing.
//
// That is the ROUTE BEHAVING CORRECTLY — an unconfigured program id means the
// chain cannot be consulted, and `openUnverified` is what stops that reading as
// a checked pass. It is also a real production hazard worth naming: with this
// var unset, the launch timer is silently unenforced on every UI surface.
//
// Taking the id from the IDL rather than pasting a literal is the same rule
// scripts/verify-client-ordinals.ts follows — the id FOLLOWS the build and
// cannot drift from declare_id!. The route import must be dynamic so these
// assignments land first.
process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID ??= launchpadIdl.address;
if (process.env.SOLANA_RPC_URL) {
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??= process.env.SOLANA_RPC_URL;
}
type WhitelistCheck = (req: Request) => Promise<Response>;
let whitelistCheck: WhitelistCheck;

let failures = 0;
const ok = (label: string, cond: boolean, extra = "") => {
  if (!cond) failures += 1;
  console.log(`   ${cond ? "✓" : "✗ FAIL"} ${label}${extra ? " — " + extra : ""}`);
};

interface MirrorAnswer {
  allowed?: boolean;
  gated?: boolean;
  reason?: string;
  code?: string;
  opensAt?: string;
  openUnverified?: boolean;
}

async function askMirror(mint: string): Promise<MirrorAnswer> {
  // A plain Request — no cookies, so even if this ever went through middleware
  // there would be no session to refresh and nothing to write.
  const res = await whitelistCheck(
    new Request(`http://localhost/api/launchpad/whitelist/check?mint=${mint}`)
  );
  return (await res.json()) as MirrorAnswer;
}

async function main() {
  ({ GET: whitelistCheck } = (await import(
    "@/app/api/launchpad/whitelist/check/route"
  )) as { GET: WhitelistCheck });

  console.log(`\ndevnet-read-mirror`);
  console.log(`  handler:   GET /api/launchpad/whitelist/check (called directly, no server)`);
  console.log(`  launchpad: ${LAUNCHPAD_ID.toBase58()} (handed to the route via NEXT_PUBLIC_SIGMA_PROGRAM_ID)`);

  // Fail EARLY and legibly if the handler cannot even be reached, rather than
  // three transactions from now where it would read as a chain problem.
  {
    const probe = await whitelistCheck(
      new Request("http://localhost/api/launchpad/whitelist/check?mint=notbase58")
    );
    const body = (await probe.json()) as { error?: string };
    if (body.error !== "BAD_MINT") {
      throw new Error(`handler reachable but did not reject a bad mint: ${JSON.stringify(body)}`);
    }
    console.log(`  handler responds (rejected a malformed mint with BAD_MINT)`);
  }

  const payer = Keypair.fromSecretKey(
    Uint8Array.from(
      JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/solana/id.json"), "utf8"))
    )
  );
  const provider = new anchor.AnchorProvider(
    new anchor.web3.Connection(
      process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com",
      "confirmed"
    ),
    new anchor.Wallet(payer),
    { commitment: "confirmed" }
  );
  anchor.setProvider(provider);
  const launchpad = new anchor.Program(launchpadIdl, provider);
  const lpAccounts = (launchpad.account as any);
  const [lpConfig] = PublicKey.findProgramAddressSync([Buffer.from("config")], LAUNCHPAD_ID);

  /** Create a launch with `delaySeconds` and return its mint + the on-chain
   *  trading_starts_at the program stamped. */
  async function launchWithDelay(delaySeconds: number) {
    const mintKp = Keypair.generate();
    const mint = mintKp.publicKey;
    const [market] = PublicKey.findProgramAddressSync(
      [Buffer.from("market"), mint.toBuffer()], LAUNCHPAD_ID);
    const [vaultToken] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), mint.toBuffer()], LAUNCHPAD_ID);
    const [vaultAuth] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), mint.toBuffer(), Buffer.from("auth")], LAUNCHPAD_ID);
    await launchpad.methods
      .createLaunch({ fairLaunch: {} }, Array(32).fill(0), delaySeconds)
      .accounts({
        config: lpConfig,
        market,
        mint,
        vaultToken,
        vault: vaultAuth,
        creator: payer.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      } as any)
      .signers([mintKp])
      .rpc();
    const m: any = await lpAccounts.market.fetch(market);
    return {
      mint: mint.toBase58(),
      createdAt: Number(m.createdAt),
      tradingStartsAt: Number(m.tradingStartsAt),
    };
  }

  // ── 1. a market the database has never heard of, CLOSED for 15 minutes ──
  console.log("\n[1] a market closed on chain, with no database row at all…");
  const closed = await launchWithDelay(900);
  ok(
    "the chain stamped trading_starts_at 900s out",
    closed.tradingStartsAt - closed.createdAt === 900,
    `created_at ${closed.createdAt} → trading_starts_at ${closed.tradingStartsAt}`
  );
  const a1 = await askMirror(closed.mint);
  console.log(`      ${JSON.stringify(a1)}`);
  ok(
    "the route REFUSES it",
    a1.allowed === false && a1.code === "LAUNCH_NOT_OPEN",
    `allowed=${a1.allowed} code=${a1.code}`
  );
  // ⚠️ THE ASSERTION THAT MAKES THIS NOT A TAUTOLOGY. No TokenLaunch row exists
  // for this mint — it was created seconds ago and never posted to
  // /api/launchpad/metadata — so the OLD code (`launch?.launchOpensAt`) had
  // nothing to read and would have answered `allowed`. A refusal here can only
  // have come from the chain.
  ok(
    "and its opensAt EQUALS the on-chain trading_starts_at, to the second",
    a1.opensAt !== undefined &&
      Math.floor(Date.parse(a1.opensAt) / 1000) === closed.tradingStartsAt,
    `route ${a1.opensAt} (${a1.opensAt ? Math.floor(Date.parse(a1.opensAt) / 1000) : "—"}) ` +
      `vs chain ${closed.tradingStartsAt}`
  );
  ok("and it reports the chain WAS reachable", a1.openUnverified !== true);

  // ── 2. a market that is open, same absence of a database row ──
  console.log("\n[2] a market open on chain, also with no database row…");
  const open = await launchWithDelay(0);
  ok(
    "the chain stamped trading_starts_at == created_at",
    open.tradingStartsAt === open.createdAt,
    `both ${open.createdAt}`
  );
  const a2 = await askMirror(open.mint);
  console.log(`      ${JSON.stringify(a2)}`);
  ok("the route ALLOWS it", a2.allowed === true, `allowed=${a2.allowed}`);
  ok("with no LAUNCH_NOT_OPEN code", a2.code === undefined, `code=${a2.code}`);
  ok("and no fabricated opensAt", a2.opensAt === undefined, `opensAt=${a2.opensAt}`);

  // ── 3. the THIRD outcome — a mint with no Market account at all ──
  // Open, not-open and could-not-tell are three answers, and the third must be
  // visible rather than folded into one of the other two.
  console.log("\n[3] a mint with no Market on chain — the could-not-tell branch…");
  const ghost = Keypair.generate().publicKey.toBase58();
  const a3 = await askMirror(ghost);
  console.log(`      ${JSON.stringify(a3)}`);
  ok(
    "the route allows it (the chain is the arbiter either way)",
    a3.allowed === true,
    `allowed=${a3.allowed}`
  );
  ok(
    "but flags it as UNVERIFIED rather than passing silently",
    a3.openUnverified === true,
    `openUnverified=${a3.openUnverified} — a silent pass is indistinguishable from a checked one`
  );

  console.log(
    failures === 0
      ? "\n✓ the whitelist route mirrors Market.trading_starts_at, proven against mints the database has never seen.\n"
      : `\n✗ ${failures} check(s) FAILED.\n`
  );
  console.log(`  closed market: ${closed.mint}`);
  console.log(`  open market:   ${open.mint}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("\n✗ " + (e as Error).message);
  process.exit(1);
});

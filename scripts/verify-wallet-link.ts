/**
 * verify-wallet-link.ts — the proof behind linking an external wallet
 * (src/lib/wallets/externalLink.ts), exercised with throwaway keys.
 *
 * Linking writes a Wallet row that says "this person controls this address".
 * The only evidence is a signature over a message naming THIS account, so the
 * check has to refuse every near miss. Pinned here:
 *
 *   1. a Solana (ed25519) and an EVM (EIP-191) signature over the built
 *      message verify, for the address that signed
 *   2. the same signature is refused for another address, another account
 *      (Request ID), another domain, another nonce or another Issued At:
 *      the server rebuilds the message from its own session, so any field
 *      the client changes breaks the signature
 *   3. malformed signatures, wrong lengths and wrong encodings are refused
 *      without throwing
 *   4. the window: fresh is ok, past ten minutes is expired, more than a
 *      minute ahead is early, a non-canonical timestamp is malformed
 *   5. the message is EIP-4361 shaped: EIP-55 address, Chain ID on EVM only,
 *      Request ID = the user id, a statement with no line break in it
 *   6. address normalisation: EVM lowercased, Solana must decode to 32 bytes
 *   7. (source) the link route never promotes an EXTERNAL row to primary,
 *      never trusts a client-sent message, and resolveWallet() never hands
 *      an EXTERNAL row to a money path
 *
 * Offline: no RPC, no database, no keys beyond the ones generated here.
 *   npx tsx scripts/verify-wallet-link.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import {
  buildLinkMessage,
  linkExpiresAt,
  linkInputIsWellFormed,
  linkWindow,
  normalizeLinkAddress,
  verifyLinkSignature,
  LINK_TTL_MS,
  LINK_SKEW_MS,
  type LinkMessageInput,
} from "../src/lib/wallets/externalLink";

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passes++;
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}`, detail ?? "");
  }
}

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");

async function main() {
  const now = Date.now();
  const issuedAt = new Date(now).toISOString();
  const base = {
    domain: "sigmadex.io",
    uri: "https://sigmadex.io",
    userId: "clxuser0000000000000000001",
    handle: "max",
    nonce: "0123456789abcdef0123456789abcdef",
    issuedAt,
    chainId: 1,
  };

  // ── 1/2. Solana ──────────────────────────────────────────────────────
  console.log("Solana (ed25519)");
  const sol = nacl.sign.keyPair();
  const solAddr = bs58.encode(sol.publicKey);
  const solIn: LinkMessageInput = { ...base, chainType: "solana", address: solAddr };
  const solMsg = buildLinkMessage(solIn);
  const solSig = b64(nacl.sign.detached(new TextEncoder().encode(solMsg), sol.secretKey));
  check(
    "the signing wallet verifies",
    await verifyLinkSignature({ chainType: "solana", address: solAddr, message: solMsg, signature: solSig })
  );
  const other = bs58.encode(nacl.sign.keyPair().publicKey);
  check(
    "another address is refused",
    !(await verifyLinkSignature({ chainType: "solana", address: other, message: solMsg, signature: solSig }))
  );
  for (const [field, value] of [
    ["userId", "clxuser0000000000000000002"],
    ["domain", "sigmadex.io.evil.example"],
    ["nonce", "fedcba9876543210fedcba9876543210"],
    ["issuedAt", new Date(now + 1000).toISOString()],
    ["handle", "someoneelse"],
  ] as const) {
    const rebuilt = buildLinkMessage({ ...solIn, [field]: value });
    check(
      `a different ${field} breaks the signature`,
      !(await verifyLinkSignature({ chainType: "solana", address: solAddr, message: rebuilt, signature: solSig }))
    );
  }
  check(
    "an EVM-shaped signature is refused on Solana",
    !(await verifyLinkSignature({ chainType: "solana", address: solAddr, message: solMsg, signature: "0x" + "ab".repeat(65) }))
  );
  check(
    "a 63-byte signature is refused",
    !(await verifyLinkSignature({ chainType: "solana", address: solAddr, message: solMsg, signature: b64(new Uint8Array(63)) }))
  );
  check(
    "a base58 (not base64) signature is refused",
    !(await verifyLinkSignature({
      chainType: "solana",
      address: solAddr,
      message: solMsg,
      signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(solMsg), sol.secretKey)),
    }))
  );
  check(
    "garbage does not throw",
    !(await verifyLinkSignature({ chainType: "solana", address: "not-an-address", message: solMsg, signature: "%%%" }))
  );

  // ── 1/2. EVM ─────────────────────────────────────────────────────────
  console.log("EVM (EIP-191 personal_sign)");
  const acct = privateKeyToAccount(generatePrivateKey());
  const evmIn: LinkMessageInput = { ...base, chainType: "ethereum", address: acct.address.toLowerCase() };
  const evmMsg = buildLinkMessage(evmIn);
  const evmSig = await acct.signMessage({ message: evmMsg });
  check(
    "the signing account verifies (lowercase address)",
    await verifyLinkSignature({ chainType: "ethereum", address: acct.address.toLowerCase(), message: evmMsg, signature: evmSig })
  );
  check(
    "the signing account verifies (checksummed address)",
    await verifyLinkSignature({ chainType: "ethereum", address: acct.address, message: evmMsg, signature: evmSig })
  );
  const acct2 = privateKeyToAccount(generatePrivateKey());
  check(
    "another account is refused",
    !(await verifyLinkSignature({ chainType: "ethereum", address: acct2.address, message: evmMsg, signature: evmSig }))
  );
  for (const [field, value] of [
    ["userId", "clxuser0000000000000000002"],
    ["domain", "evil.example"],
    ["chainId", 8453],
    ["issuedAt", new Date(now - 1000).toISOString()],
  ] as const) {
    const rebuilt = buildLinkMessage({ ...evmIn, [field]: value });
    check(
      `a different ${field} breaks the signature`,
      !(await verifyLinkSignature({ chainType: "ethereum", address: acct.address, message: rebuilt, signature: evmSig }))
    );
  }
  check(
    "a Solana-shaped signature is refused on EVM",
    !(await verifyLinkSignature({ chainType: "ethereum", address: acct.address, message: evmMsg, signature: solSig }))
  );
  check(
    "a truncated signature is refused",
    !(await verifyLinkSignature({ chainType: "ethereum", address: acct.address, message: evmMsg, signature: evmSig.slice(0, 120) }))
  );

  // ── 4. The window ────────────────────────────────────────────────────
  console.log("window");
  check("fresh is ok", linkWindow(issuedAt, now) === "ok");
  check("just inside ten minutes is ok", linkWindow(issuedAt, now + LINK_TTL_MS - 1) === "ok");
  check("past ten minutes is expired", linkWindow(issuedAt, now + LINK_TTL_MS + 1) === "expired");
  check("inside the skew is ok", linkWindow(new Date(now + LINK_SKEW_MS - 1000).toISOString(), now) === "ok");
  check("beyond the skew is early", linkWindow(new Date(now + LINK_SKEW_MS + 1000).toISOString(), now) === "early");
  check("a non-canonical timestamp is malformed", linkWindow(issuedAt.replace("Z", "+00:00"), now) === "malformed");
  check("a number is malformed", linkWindow(now, now) === "malformed");
  check("expiry is issuedAt + ten minutes", Date.parse(linkExpiresAt(issuedAt)) - Date.parse(issuedAt) === LINK_TTL_MS);

  // ── 5. Shape ─────────────────────────────────────────────────────────
  console.log("message shape");
  const evmLines = evmMsg.split("\n");
  check("EVM header names the domain", evmLines[0] === "sigmadex.io wants you to sign in with your Ethereum account:");
  check("EVM address is EIP-55", evmLines[1] === acct.address);
  check("EVM carries a Chain ID", evmLines.includes("Chain ID: 1"));
  check("Solana carries no Chain ID", !solMsg.includes("Chain ID:"));
  check("Request ID is the user id", evmLines.at(-1) === `Request ID: ${base.userId}`);
  check("statement names the handle", evmLines[3] === "Link this wallet to Sigma account @max.");
  const odd = buildLinkMessage({ ...evmIn, handle: "max\nURI: https://evil.example" });
  check("a handle with a line break never enters the message", !odd.includes("evil") && odd.split("\n")[3] === "Link this wallet to your Sigma account.");
  check("a null handle uses the plain statement", buildLinkMessage({ ...evmIn, handle: null }).split("\n")[3] === "Link this wallet to your Sigma account.");
  check("well-formed input passes", linkInputIsWellFormed(evmIn) && linkInputIsWellFormed(solIn));
  check("a short nonce fails", !linkInputIsWellFormed({ ...evmIn, nonce: "abc" }));
  check("a zero chain id fails", !linkInputIsWellFormed({ ...evmIn, chainId: 0 }));
  check("a domain with a slash fails", !linkInputIsWellFormed({ ...evmIn, domain: "a/b" }));

  // ── 6. Normalisation ─────────────────────────────────────────────────
  console.log("addresses");
  check("EVM is lowercased", normalizeLinkAddress("ethereum", acct.address) === acct.address.toLowerCase());
  check("EVM junk is refused", normalizeLinkAddress("ethereum", "0x1234") === null);
  check("Solana is kept verbatim", normalizeLinkAddress("solana", solAddr) === solAddr);
  check("Solana that does not decode to 32 bytes is refused", normalizeLinkAddress("solana", "3333333333333333333333333333333333") === null);
  check("an EVM address is not a Solana address", normalizeLinkAddress("solana", acct.address) === null);

  // ── 7. Source pins ───────────────────────────────────────────────────
  console.log("source");
  const root = join(__dirname, "..");
  const read = (p: string) => readFileSync(join(root, p), "utf8");
  const route = read("src/app/api/wallets/link/route.ts");
  const start = route.indexOf("async function linkExternal");
  const end = route.indexOf("export async function GET");
  const externalArm = start >= 0 && end > start ? route.slice(start, end) : "";
  check("the link route has an external arm", externalArm.length > 0);
  check(
    "the external arm writes provider EXTERNAL and isPrimary false, and never promotes",
    externalArm.includes('provider: "EXTERNAL"') &&
      externalArm.includes("isPrimary: false") &&
      !/isPrimary"?\s*=\s*TRUE|isPrimary:\s*true/.test(externalArm) &&
      !externalArm.includes("$executeRaw")
  );
  check(
    "the external arm rebuilds the message and verifies before it writes",
    externalArm.includes("buildLinkMessage(") &&
      !/\.message\b/.test(externalArm.replace(/e\.message|err\.message/g, "")) &&
      externalArm.indexOf("verifyLinkSignature(") > 0 &&
      externalArm.indexOf("verifyLinkSignature(") < externalArm.indexOf("prisma.wallet.create(")
  );
  check(
    "the external arm refuses while an unfenced deposit watcher holds the lease",
    externalArm.includes("unfencedWatcherIsLive(") && externalArm.includes("LINKING_PAUSED")
  );

  // The fence: every money path reads Wallet rows through LEDGER_WALLET_WHERE.
  const fenced: Array<[string, RegExp, number]> = [
    // [file, the guarded read, how many such reads the file must have]
    ["scripts/usdc-deposit-watcher.ts", /prisma\.wallet\.findMany\(\{\s*where:\s*\{\s*\.\.\.LEDGER_WALLET_WHERE,\s*caip2:/g, 2],
    ["src/lib/ledger/reconcile.ts", /db\.wallet\.findMany\(\{\s*where:\s*LEDGER_WALLET_WHERE,/g, 1],
    ["src/app/api/ledger/custody/route.ts", /prisma\.wallet\.findMany\(\{\s*where:\s*\{\s*\.\.\.LEDGER_WALLET_WHERE,\s*userId:/g, 1],
    ["src/app/api/positions/route.ts", /prisma\.wallet\.findMany\(\{\s*where:\s*\{\s*\.\.\.LEDGER_WALLET_WHERE,\s*userId:/g, 1],
    ["src/lib/wallets/resolve.ts", /resolveWallet[\s\S]{0,1200}?where:\s*\{\s*\.\.\.LEDGER_WALLET_WHERE,\s*userId,\s*caip2:/g, 1],
  ];
  for (const [file, re, n] of fenced) {
    const src = read(file);
    const hits = src.match(re)?.length ?? 0;
    check(`${file}: ${n} Wallet read(s) fenced with LEDGER_WALLET_WHERE`, hits === n, `found ${hits}`);
  }
  const watcher = read("scripts/usdc-deposit-watcher.ts");
  const unguarded = watcher.match(/prisma\.wallet\.find(Many|First|Unique)\(/g)?.length ?? 0;
  check("the deposit watcher reads Wallet nowhere else", unguarded === 2, `found ${unguarded}`);
  check(
    "the deposit watcher marks its lease holder with the fence mark",
    /LEASE_HOLDER = `\$\{DEPOSIT_WATCHER_FENCE_MARK\}/.test(watcher) &&
      watcher.includes("const LEASE_NAME = DEPOSIT_WATCHER_LEASE_NAME;")
  );
  const resolveSrc = read("src/lib/wallets/resolve.ts");
  check(
    "resolveWallet's legacy fallback skips a column that names a linked wallet",
    /provider:\s*"EXTERNAL"[\s\S]{0,400}linked\.has\(user\.embeddedWalletAddress\)/.test(resolveSrc) &&
      resolveSrc.includes("!linked.has(user.walletAddress)")
  );

  // The lease check itself.
  const { unfencedWatcherIsLive, DEPOSIT_WATCHER_FENCE_MARK } = await import("../src/lib/wallets/custody");
  const later = new Date(now + 60_000);
  const earlier = new Date(now - 1);
  check("no lease: not live", !unfencedWatcherIsLive(null, new Date(now)));
  check("expired unmarked lease: not live", !unfencedWatcherIsLive({ holder: "123-abc", expiresAt: earlier }, new Date(now)));
  check("live unmarked lease: live (refuse)", unfencedWatcherIsLive({ holder: "123-abc", expiresAt: later }, new Date(now)));
  check(
    "live marked lease: fenced (allow)",
    !unfencedWatcherIsLive({ holder: `${DEPOSIT_WATCHER_FENCE_MARK}123-abc`, expiresAt: later }, new Date(now))
  );

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

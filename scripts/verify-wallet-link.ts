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
 *   8. a linked wallet's own stock buy (/api/wallets/linked-buy): the
 *      binding refuses every forgery; /submit relays only the exact bytes
 *      built (Sigma's fee leg included), signed by that wallet; a leg that
 *      cannot ride is a refusal, never a fee-free buy; one whole order runs
 *      offline against fake routes; the routes never touch the ledger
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
    // A ledger intent or withdrawal is signed by a ledger wallet, never a linked one.
    ["src/app/api/intents/[id]/submit/route.ts", /prisma\.wallet\.findFirst\(\{\s*where:\s*\{\s*\.\.\.LEDGER_WALLET_WHERE,\s*userId:\s*user\.id,/g, 1],
    ["src/app/api/withdrawals/[id]/submit/route.ts", /prisma\.wallet\.findFirst\(\{\s*where:\s*\{\s*\.\.\.LEDGER_WALLET_WHERE,\s*userId:\s*user\.id,/g, 1],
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

  // ── 8. The active wallet (founder 2026-12-11: a linked wallet signs its own
  //       trades; perps and launches stay on the Sigma wallet) ─────────────
  console.log("active wallet: which address trades are built for");
  const { resolveTradingSolana } = await import("../src/lib/wallet/activeWallet");
  const privyA = bs58.encode(nacl.sign.keyPair().publicKey);
  const privyB = bs58.encode(nacl.sign.keyPair().publicKey);
  const phantomC = bs58.encode(nacl.sign.keyPair().publicKey);
  const listed = new Set([privyA, privyB]);
  check("nothing picked: the Sigma wallet", resolveTradingSolana(undefined, privyA, listed) === privyA);
  check("the other Privy wallet, while Privy lists it", resolveTradingSolana({ address: privyB, kind: "sigma" }, privyA, listed) === privyB);
  check(
    "a Privy pick Privy does not list falls back to the Sigma wallet, never a payer nothing signs for",
    resolveTradingSolana({ address: phantomC, kind: "sigma" }, privyA, listed) === privyA
  );
  check("a linked Phantom: itself", resolveTradingSolana({ address: phantomC, kind: "phantom" }, privyA, listed) === phantomC);

  console.log("signing: each payer goes to the wallet that holds its key");
  const { buildSolanaWindowSigner, routeSolanaSigning } = await import("../src/lib/solana/solanaWindowSigner");
  const { Keypair, SystemProgram, Transaction } = await import("@solana/web3.js");
  const sigmaKp = Keypair.generate();
  const linkedKp = Keypair.generate();
  const strangerKp = Keypair.generate();
  const signWith = (kp: InstanceType<typeof Keypair>) => async ({ transaction }: { transaction: Uint8Array }) => {
    const tx = Transaction.from(transaction);
    tx.partialSign(kp);
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false });
  };
  const calls: string[] = [];
  const privySign = async (a: { transaction: Uint8Array; address: string }) => {
    calls.push(`privy:${a.address}`);
    return signWith(sigmaKp)(a);
  };
  const linkedSign = async (a: { transaction: Uint8Array; address: string }) => {
    calls.push(`linked:${a.address}`);
    return signWith(linkedKp)(a);
  };
  const windowSigner = buildSolanaWindowSigner(
    sigmaKp.publicKey.toBase58(),
    new Set([sigmaKp.publicKey.toBase58(), linkedKp.publicKey.toBase58()]),
    routeSolanaSigning({ address: linkedKp.publicKey.toBase58() }, privySign, linkedSign)
  );
  const transfer = (payer: InstanceType<typeof Keypair>) => {
    const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: "11111111111111111111111111111111" });
    tx.add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: strangerKp.publicKey, lamports: 1 }));
    return tx;
  };
  const linkedSigned = await windowSigner.signTransaction(transfer(linkedKp));
  check(
    "a trade paid by the active linked wallet is signed in that wallet, not by Privy",
    calls.join() === `linked:${linkedKp.publicKey.toBase58()}` && linkedSigned.verifySignatures()
  );
  calls.length = 0;
  const sigmaSigned = await windowSigner.signTransaction(transfer(sigmaKp));
  check(
    "anything paid by the Sigma wallet (launches, payments) still signs through Privy",
    calls.join() === `privy:${sigmaKp.publicKey.toBase58()}` && sigmaSigned.verifySignatures()
  );
  calls.length = 0;
  let refused = false;
  try {
    await windowSigner.signTransaction(transfer(strangerKp));
  } catch {
    refused = true;
  }
  check("a payer that is neither is refused before any wallet is asked", refused && calls.length === 0);
  check("the published address stays the Sigma wallet", windowSigner.address === sigmaKp.publicKey.toBase58());

  console.log("a linked Phantom on the Wallet Standard, and MetaMask on EIP-1193 (fake window)");
  const fakeWindow = new EventTarget() as EventTarget & Record<string, unknown>;
  (globalThis as unknown as { window: unknown }).window = fakeWindow;
  let phantomAccount = { address: linkedKp.publicKey.toBase58(), publicKey: linkedKp.publicKey.toBytes(), chains: ["solana:devnet"] };
  const phantomCalls: string[] = [];
  const fakePhantom = {
    version: "1.0.0",
    name: "Phantom",
    chains: ["solana:devnet"],
    get accounts() {
      return [phantomAccount];
    },
    features: {
      "standard:connect": { connect: async () => ({ accounts: [phantomAccount] }) },
      "solana:signMessage": { signMessage: async () => [] },
      "solana:signTransaction": {
        signTransaction: async (input: { account: { address: string }; transaction: Uint8Array; chain?: string }) => {
          phantomCalls.push(`${input.account.address}@${input.chain}`);
          return [{ signedTransaction: await signWith(linkedKp)({ transaction: input.transaction }) }];
        },
      },
    },
  };
  fakeWindow.addEventListener("wallet-standard:app-ready", (e) =>
    (e as CustomEvent).detail.register(fakePhantom)
  );
  const ext = await import("../src/lib/wallet/externalWallets");
  const unsigned = transfer(linkedKp).serialize({ requireAllSignatures: false, verifySignatures: false });
  const signedBytes = await ext.signSolanaWithLinkedWallet("phantom", linkedKp.publicKey.toBase58(), unsigned, "solana:devnet");
  check(
    "Phantom signs the bytes as the picked account, on the app's cluster",
    Transaction.from(signedBytes).verifySignatures() &&
      phantomCalls.join() === `${linkedKp.publicKey.toBase58()}@solana:devnet`
  );
  phantomAccount = { address: strangerKp.publicKey.toBase58(), publicKey: strangerKp.publicKey.toBytes(), chains: ["solana:devnet"] };
  let wrongAccount = "";
  try {
    await ext.signSolanaWithLinkedWallet("phantom", linkedKp.publicKey.toBase58(), unsigned, "solana:devnet");
  } catch (e) {
    wrongAccount = (e as { code?: string }).code ?? "";
  }
  check("Phantom switched to another account in its own app is refused, not asked to sign", wrongAccount === "WRONG_ACCOUNT");

  const mmFrom = privateKeyToAccount(generatePrivateKey()).address;
  const mmCalls: Array<{ method: string; params?: unknown[] }> = [];
  let mmChain = "0x1";
  const fakeMetaMask = {
    isMetaMask: true,
    request: async ({ method, params }: { method: string; params?: unknown[] }) => {
      mmCalls.push({ method, params });
      if (method === "eth_requestAccounts") return [mmFrom.toLowerCase()];
      if (method === "eth_chainId") return mmChain;
      if (method === "wallet_switchEthereumChain") {
        const err = new Error("Unrecognized chain ID") as Error & { code: number };
        err.code = 4902;
        throw err;
      }
      if (method === "wallet_addEthereumChain") {
        mmChain = (params?.[0] as { chainId: string }).chainId;
        return null;
      }
      if (method === "eth_sendTransaction") return "0x" + "ab".repeat(32);
      throw new Error(`unexpected ${method}`);
    },
  };
  fakeWindow.ethereum = fakeMetaMask;
  const hash = await ext.sendEvmWithLinkedWallet(
    mmFrom,
    { id: 46630, name: "Robinhood Chain Testnet", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrl: "https://rpc.testnet.chain.robinhood.com" },
    { to: "0x0000000000000000000000000000000000000001", data: "0x", value: 1000n, gas: 21000n }
  );
  const sent = mmCalls.find((c) => c.method === "eth_sendTransaction")?.params?.[0] as Record<string, string> | undefined;
  check(
    "MetaMask adds an unknown chain (4902), then sends from the picked account with hex value and gas",
    hash === "0x" + "ab".repeat(32) &&
      mmCalls.map((c) => c.method).join() ===
        "eth_requestAccounts,eth_chainId,wallet_switchEthereumChain,wallet_addEthereumChain,eth_sendTransaction" &&
      sent?.from === mmFrom && sent?.value === "0x3e8" && sent?.gas === "0x5208"
  );
  let mmWrong = "";
  try {
    await ext.sendEvmWithLinkedWallet(
      privateKeyToAccount(generatePrivateKey()).address,
      { id: 46630, name: "x", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrl: "https://x" },
      { to: "0x0000000000000000000000000000000000000001", data: "0x", value: 0n }
    );
  } catch (e) {
    mmWrong = (e as { code?: string }).code ?? "";
  }
  check("MetaMask on another account is refused before anything is sent", mmWrong === "WRONG_ACCOUNT");

  console.log("the pick: stored under sigma:, so a sign-out or account switch clears it");
  const store = new Map<string, string>();
  fakeWindow.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  const aw = await import("../src/lib/wallet/activeWallet");
  aw.setActiveWallet("solana", { address: phantomC, kind: "phantom" });
  check("a pick reads back", aw.getActiveWallets().solana?.address === phantomC && aw.getActiveWallets().solana?.kind === "phantom");
  const storedKey = [...store.keys()].find((k) => k.startsWith("sigma:")) ?? "";
  check("it is stored under the sigma: prefix that clearUserLocalState sweeps", storedKey.startsWith("sigma:"), [...store.keys()]);
  store.delete(storedKey); // what clearUserLocalState does, without notifying anyone
  check("a sweep is seen at once, with no notification", aw.getActiveWallets().solana === undefined);
  store.set(storedKey, JSON.stringify({ solana: { address: phantomC, kind: "metamask" }, ethereum: { address: "0xabc", kind: "phantom" } }));
  check("a hand-edited pick naming the wrong kind for its chain is ignored", Object.keys(aw.getActiveWallets()).length === 0);
  aw.setActiveWallet("solana", { address: phantomC, kind: "backpack" });
  aw.setActiveWallet("solana", null);
  check("choosing the Sigma wallet again forgets the pick", aw.getActiveWallets().solana === undefined && store.size === 0);

  console.log("source: what the active wallet may and may not reach");
  const sigmaSrc = read("src/lib/solana/useSigma.ts");
  const bodyOf = (src: string, name: string) => {
    const at = src.indexOf(`  const ${name} = useCallback(`);
    if (at < 0) return "";
    const next = src.indexOf("\n  const ", at + 10);
    return src.slice(at, next > at ? next : undefined);
  };
  for (const fn of ["buy", "sell", "claimPresale", "refundPresale", "fetchContribution", "quoteBuy"]) {
    const body = bodyOf(sigmaSrc, fn);
    check(`useSigma.${fn} is built for the trading wallet`, body.includes("tradeAddress") && !body.includes("wallet.address"), body.length);
  }
  for (const fn of ["createPumpMax", "createFairLaunch", "createSplitLaunch", "createZerocapLaunch", "claimFeeVault", "configureBigRed", "lockFeeShares"]) {
    const body = bodyOf(sigmaSrc, fn);
    check(`useSigma.${fn} stays on the Sigma wallet (launches, fees, Big Red)`, body.length > 0 && !body.includes("tradeAddress"), body.length);
  }
  check(
    "useSigma.walletAddress (the launch creator) is still the Sigma wallet",
    /walletAddress: wallet\.address,\s*\n\s*tradeWalletAddress: tradeAddress,/.test(sigmaSrc)
  );
  for (const file of ["src/lib/evm/useEvmLaunch.ts", "src/lib/evm/useEvmClaims.ts", "src/lib/evm/useEvmBigRed.ts"]) {
    check(`${file} keeps the embedded wallet only`, !/activeWallet|externalWallets/.test(read(file)));
  }
  const { execSync } = await import("node:child_process");
  const perpsHits = execSync(
    `grep -rlE "activeWallet|externalWallets" src/features/perps src/lib/perps src/app/api/perps || true`,
    { cwd: root, encoding: "utf8" }
  ).trim();
  check("perps never reach the active wallet", perpsHits === "", perpsHits);
  // A linked wallet's own stock buy (own funds, the fee on chain) is a route
  // BESIDE the ledger rail (/api/wallets/linked-buy, pinned below); the
  // ledger rail itself must never learn the active wallet.
  const railHits = execSync(
    `grep -rlE "activeWallet|externalWallets" src/lib/stocks src/lib/execution src/app/api/intents src/app/api/withdrawals src/components/wallet/WithdrawModal.tsx || true`,
    { cwd: root, encoding: "utf8" }
  ).trim();
  check("the USD-ledger rail (stock buys, cross-chain buys, withdrawals) does not use the active wallet", railHits === "", railHits);

  await linkedBuySection(read, execSync);

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures > 0) process.exit(1);
}

/**
 * A linked wallet's own stock buy (founder 2026-12-11: "own funds, external
 * wallet pays its own USDC and gas, fee collected on-chain in the same
 * transaction"): src/lib/wallets/linkedBuy.ts, /api/wallets/linked-buy and
 * src/lib/wallet/linkedStockBuy.ts. Offline, throwaway keys.
 */
async function linkedBuySection(
  read: (p: string) => string,
  execSync: typeof import("node:child_process").execSync
) {
  console.log("linked-wallet stock buy: the binding");
  const lb = await import("../src/lib/wallets/linkedBuy");
  const { createHash, createHmac } = await import("node:crypto");
  check("no server secret, no binding key", lb.linkedBuyKey({}) === null);
  const key = lb.linkedBuyKey({ PRIVY_APP_SECRET: "test-secret" })!;
  const creatorSubKey = createHmac("sha256", "test-secret").update("sigma:creator-sub-quote:v1").digest();
  check("the key is purpose-bound (not the creator-subscription quote's key)", !!key && !key.equals(creatorSubKey));
  const payer = nacl.sign.keyPair();
  const payerAddr = bs58.encode(payer.publicKey);
  const binding = {
    v: 1 as const,
    u: "user-1",
    a: payerAddr,
    m: "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
    h: "a".repeat(64),
    n: "5000000",
    f: "35000",
    x: Date.now() + lb.LINKED_BUY_TTL_MS,
  };
  const token = lb.signLinkedBuyBinding(binding, key);
  check("a binding reads back exactly", JSON.stringify(lb.readLinkedBuyBinding(token, key)) === JSON.stringify(binding));
  const [body, mac] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...binding, f: "0" })).toString("base64url");
  check("a binding with its fee edited is refused", lb.readLinkedBuyBinding(`${forged}.${mac}`, key) === null);
  const other = lb.linkedBuyKey({ PRIVY_APP_SECRET: "another-secret" })!;
  check("a binding made under another key is refused", lb.readLinkedBuyBinding(lb.signLinkedBuyBinding(binding, other), key) === null);
  check("a truncated MAC is refused", lb.readLinkedBuyBinding(`${body}.${mac.slice(0, -2)}`, key) === null);
  for (const bad of ["", "x", "a.b.c", body, 42, null, `${body}.`]) {
    check(`garbage binding ${JSON.stringify(bad)?.slice(0, 20)} is refused without throwing`, lb.readLinkedBuyBinding(bad, key) === null);
  }
  const badHash = lb.signLinkedBuyBinding({ ...binding, h: "nothex" }, key);
  check("a binding whose message hash is not 64 hex is refused", lb.readLinkedBuyBinding(badHash, key) === null);

  console.log("linked-wallet stock buy: the signed bytes");
  const web3 = await import("@solana/web3.js");
  const fee = await import("../src/lib/execution/feeLeg");
  const payerKey = new web3.PublicKey(payer.publicKey);
  const treasury = web3.Keypair.generate().publicKey;
  const leg = fee.buildSolanaFeeLeg({ payer: payerKey, treasuryOwner: treasury, feeRaw: 35_000n });
  const swapStandIn = new web3.TransactionInstruction({
    programId: new web3.PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
    keys: [{ pubkey: payerKey, isSigner: true, isWritable: true }],
    data: Buffer.from("swap stand-in"),
  });
  const compile = (ixs: InstanceType<typeof web3.TransactionInstruction>[], feePayer = payerKey) =>
    new web3.VersionedTransaction(
      new web3.TransactionMessage({
        payerKey: feePayer,
        recentBlockhash: bs58.encode(new Uint8Array(32).fill(7)),
        instructions: ixs,
      }).compileToV0Message()
    );
  const tx = compile([swapStandIn, leg.instruction]);
  const builtHash = lb.messageHashHex(tx.message.serialize());
  check("the bound hash is SHA-256 of the message bytes", builtHash === createHash("sha256").update(Buffer.from(tx.message.serialize())).digest("hex"));
  check("unsigned bytes are refused", lb.linkedSignatureProblem(tx, payerAddr) === "the transaction is not signed");
  tx.signatures[0] = nacl.sign.detached(tx.message.serialize(), payer.secretKey);
  check("signing does not change the bound hash", lb.messageHashHex(tx.message.serialize()) === builtHash);
  check("the wallet's own signature verifies", lb.linkedSignatureProblem(tx, payerAddr) === null);
  check("…but not for another address", lb.linkedSignatureProblem(tx, bs58.encode(nacl.sign.keyPair().publicKey)) !== null);
  const corrupt = web3.VersionedTransaction.deserialize(tx.serialize());
  corrupt.signatures[0] = new Uint8Array(corrupt.signatures[0]);
  corrupt.signatures[0][5] ^= 1;
  check("a corrupted signature is refused before broadcast", lb.linkedSignatureProblem(corrupt, payerAddr) === "the signature does not verify");
  const stranger = nacl.sign.keyPair();
  const forgedSig = web3.VersionedTransaction.deserialize(tx.serialize());
  forgedSig.signatures[0] = nacl.sign.detached(forgedSig.message.serialize(), stranger.secretKey);
  check("a signature by another key over the same bytes is refused", lb.linkedSignatureProblem(forgedSig, payerAddr) === "the signature does not verify");
  const stripped = compile([swapStandIn]);
  check("the same swap with Sigma's fee leg stripped hashes differently (refused at /submit)", lb.messageHashHex(stripped.message.serialize()) !== builtHash);
  const twoSigners = compile([
    swapStandIn,
    new web3.TransactionInstruction({
      programId: swapStandIn.programId,
      keys: [{ pubkey: treasury, isSigner: true, isWritable: false }],
      data: Buffer.from("x"),
    }),
  ]);
  check("bytes needing a second signer are refused", lb.linkedSignatureProblem(twoSigners, payerAddr) === "2 signatures are required, not 1");
  check("the compiled leg is exactly Sigma's fee leg", fee.solanaFeeLegProblem(
    web3.TransactionMessage.decompile(tx.message).instructions.at(-1)!,
    leg
  ) === null);

  console.log("linked-wallet stock buy: the fee rides, or no buy");
  check("an embedded leg builds", lb.linkedBuyFeeRefusal(fee.embeddedFeeLegRecord(leg), "NVDAx") === null);
  for (const reason of ["payer_short_of_fee", "tx_too_large", "leg_failed_simulation", "treasury_account_missing", "provider_cannot_pair", "watcher_not_ready"] as const) {
    const r = lb.linkedBuyFeeRefusal(fee.bookedFeeLegRecord(reason, 35_000n), "NVDAx");
    check(`a leg booked for ${reason} is a refusal, never a fee-free buy`, r?.code === "FEE_LEG_UNAVAILABLE" && r.reason === reason && /Nothing was charged\.$/.test(r.detail), r);
  }
  const none = lb.linkedBuyFeeRefusal(null, "NVDAx");
  check("no record at all is a refusal", none?.code === "FEE_LEG_UNAVAILABLE" && none.reason === "no_record");
  check("a refusal names the stock and the way back", /^NVDAx can't be bought from this wallet/.test(none!.detail) && /Sigma wallet/.test(none!.detail));

  console.log("linked-wallet stock buy: addresses");
  check("a canonical address passes", lb.canonicalSolanaAddress(payerAddr) === payerAddr);
  check("a character outside base58 is refused", lb.canonicalSolanaAddress(payerAddr.slice(0, -1) + "0") === null);
  check("a key that is not 32 bytes is refused", lb.canonicalSolanaAddress(bs58.encode(new Uint8Array(31).fill(9))) === null && lb.canonicalSolanaAddress(bs58.encode(new Uint8Array(33).fill(9))) === null);
  for (const bad of ["", "0x" + "ab".repeat(20), "x".repeat(50), 7, null]) {
    check(`not an address: ${JSON.stringify(bad)?.slice(0, 16)}`, lb.canonicalSolanaAddress(bad) === null);
  }


  console.log("linked-wallet stock buy: one whole order, offline (fake routes, a throwaway key)");
  {
    const orderMod = await import("../src/lib/wallet/linkedStockOrder");
    const buyer = nacl.sign.keyPair();
    const buyerKey = new web3.PublicKey(buyer.publicKey);
    const linkedW = { kind: "phantom" as const, address: buyerKey.toBase58() };
    const extW = await import("../src/lib/wallet/externalWallets");
    const legB = fee.buildSolanaFeeLeg({ payer: buyerKey, treasuryOwner: treasury, feeRaw: 35_000n });
    const swapB = new web3.TransactionInstruction({
      programId: swapStandIn.programId,
      keys: [{ pubkey: buyerKey, isSigner: true, isWritable: true }],
      data: Buffer.from("swap stand-in"),
    });
    const unsignedB = compile([swapB, legB.instruction], buyerKey);
    const builtHex = "0x" + Buffer.from(unsignedB.serialize()).toString("hex");
    const builtMsg = Buffer.from(unsignedB.message.serialize());
    const stockSol = { chain: "solana" as const, address: binding.m, symbol: "NVDAx", name: "NVIDIA xStock", decimals: 8 };
    type Call = { url: string; method: string; body: Record<string, unknown> | null };
    let calls: Call[] = [];
    let submitReply: () => Response = () => new Response("{}", { status: 500 });
    let statusPhase = "filled";
    let buildReply: () => Response = () =>
      Response.json({
        payload: builtHex,
        binding: "BINDING-TOKEN",
        lastValidBlockHeight: "1234",
        quote: { notionalMicroUsd: "5000000", sigmaFeeMicroUsd: "35000", sigmaFeeLabel: "0.70%", costBps: 12 },
      });
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: string }) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url, method: init?.method ?? "GET", body });
      if (url === "/api/wallets/linked-buy" && body?.dryRun) {
        return Response.json({ dryRun: true, quote: { notionalMicroUsd: "5000000", sigmaFeeMicroUsd: "35000", sigmaFeeLabel: "0.70%", costBps: 12 }, blockers: [] });
      }
      if (url === "/api/wallets/linked-buy") return buildReply();
      if (url === "/api/wallets/linked-buy/submit") return submitReply();
      if (url.startsWith("/api/wallets/linked-buy/status?")) return Response.json({ phase: statusPhase, terminal: statusPhase !== "pending" });
      return new Response("not stubbed", { status: 599 });
    }) as typeof fetch;
    const signs: string[] = [];
    const sign = async (w: { address: string }, bytes: Uint8Array) => {
      signs.push(w.address);
      const t = web3.VersionedTransaction.deserialize(bytes);
      t.signatures[0] = nacl.sign.detached(t.message.serialize(), buyer.secretKey);
      return t.serialize();
    };
    let movedCount = 0;
    const deps = { sign, moved: () => void movedCount++, firstPollMs: 5, confirmWindowMs: 2_000 };
    const relayOk = () => {
      const sub = calls.find((c) => c.url === "/api/wallets/linked-buy/submit")!;
      const t = web3.VersionedTransaction.deserialize(Buffer.from(String(sub.body!.signedTx), "hex"));
      const ok = Buffer.from(t.message.serialize()).equals(builtMsg) && lb.linkedSignatureProblem(t, linkedW.address) === null;
      return { ok, sig: bs58.encode(t.signatures[0]) };
    };
    submitReply = () => Response.json({ txId: relayOk().sig });

    const r1 = await orderMod.buyLinkedStock(linkedW, stockSol, 5, 1, { expectTotalMicroUsd: 5_035_000n }, deps);
    const relayed = relayOk();
    check("a whole order fills: built, signed by the linked wallet, relayed, confirmed", r1.ok && r1.state === "filled" && r1.txId === relayed.sig, r1);
    check("…the relay got exactly the built message, validly signed, and the binding verbatim", relayed.ok && calls.find((c) => c.url.endsWith("/submit"))!.body!.binding === "BINDING-TOKEN");
    check("…the build asked for the linked wallet's own order (not a dry run)", calls[0].body!.address === linkedW.address && calls[0].body!.dryRun === undefined && calls[0].body!.amountMicroUsd === "5000000");
    check("…and the balances were told once", movedCount === 1 && signs.join() === linkedW.address);

    calls = []; signs.length = 0;
    const r2 = await orderMod.buyLinkedStock(linkedW, stockSol, 5, 1, { expectTotalMicroUsd: 5_034_999n }, deps);
    check("a total above the confirmed one is never signed", !r2.ok && r2.code === "TOTAL_CHANGED" && r2.prelock && signs.length === 0 && !calls.some((c) => c.url.endsWith("/submit")), r2);

    calls = [];
    const r3 = await orderMod.buyLinkedStock(linkedW, stockSol, 5, 1, undefined, {
      ...deps,
      sign: async () => {
        throw new extW.WalletLinkError("Cancelled in Phantom.", "REJECTED");
      },
    });
    check("a rejection in the wallet sends nothing", !r3.ok && r3.code === "REJECTED" && r3.prelock && !calls.some((c) => c.url.endsWith("/submit")), r3);

    calls = [];
    submitReply = () => Response.json({ error: "TX_DOES_NOT_MATCH", detail: "The signed transaction isn't the order that was priced. Nothing was sent." }, { status: 400 });
    const r4 = await orderMod.buyLinkedStock(linkedW, stockSol, 5, 1, undefined, deps);
    check("a relay refusal before broadcast says nothing was sent", !r4.ok && r4.code === "TX_DOES_NOT_MATCH" && r4.prelock, r4);

    calls = []; movedCount = 0;
    submitReply = () => { throw new TypeError("network down"); };
    statusPhase = "filled";
    let late: unknown = null;
    const r5 = await orderMod.buyLinkedStock(linkedW, stockSol, 5, 1, { onLate: (o) => { late = o; } }, deps);
    await new Promise((res) => setTimeout(res, 50));
    check("a lost relay answer is 'couldn't confirm', never 'nothing was sent'", !r5.ok && r5.code === "UNCONFIRMED" && !r5.prelock && /check Phantom/.test(r5.detail), r5);
    check("…and the signature is still watched, and its fill reported", JSON.stringify(late) === JSON.stringify({ ok: true }) && movedCount === 1, late);

    submitReply = () => Response.json({ txId: relayOk().sig });
    statusPhase = "failed";
    const r6 = await orderMod.buyLinkedStock(linkedW, stockSol, 5, 1, undefined, deps);
    check("an on-chain failure says only the network fee was spent", !r6.ok && r6.code === "FAILED" && !r6.prelock && /only the network fee/.test(r6.detail), r6);
    statusPhase = "expired";
    const r7 = await orderMod.buyLinkedStock(linkedW, stockSol, 5, 1, undefined, deps);
    check("a dead blockhash with no landing is 'nothing was charged'", !r7.ok && r7.code === "EXPIRED" && r7.prelock, r7);
    statusPhase = "filled";

    calls = [];
    const r8 = await orderMod.buyLinkedStock(linkedW, { ...stockSol, chain: "base" }, 5, 1, undefined, deps);
    check("a cross-chain stock is refused from a linked wallet, before any request", !r8.ok && r8.code === "NOT_A_SOLANA_STOCK" && calls.length === 0, r8);

    let releaseBuild: () => void = () => {};
    buildReply = () => {
      const held = new Promise<Response>((res) => {
        releaseBuild = () => res(Response.json({ error: "FEE_NOT_COLLECTABLE", detail: "NVDAx can't be bought from a connected wallet yet. Switch to your Sigma wallet to buy it from your balance. Nothing was charged." }, { status: 409 }));
      });
      return held as unknown as Response;
    };
    const first = orderMod.buyLinkedStock(linkedW, stockSol, 5, 1, undefined, deps);
    await new Promise((res) => setTimeout(res, 5));
    const second = await orderMod.buyLinkedStock(linkedW, stockSol, 7, 1, undefined, deps);
    releaseBuild();
    const firstDone = await first;
    check("one order per stock at a time", !second.ok && second.code === "IN_FLIGHT", second);
    check("a closed fee treasury is the server's own sentence, before anything is signed", !firstDone.ok && firstDone.code === "FEE_NOT_COLLECTABLE" && firstDone.prelock && /Sigma wallet/.test(firstDone.detail), firstDone);

    const p1 = await orderMod.previewLinkedStock(linkedW, stockSol, 5, 1);
    check("a preview is a dry run that prices the fee on top", p1.ok && p1.notionalMicroUsd === 5_000_000n && p1.sigmaFeeMicroUsd === 35_000n && calls.at(-1)!.body!.dryRun === true, p1);
    globalThis.fetch = realFetch;
  }

  console.log("source: the linked-wallet buy route");
  const route = read("src/app/api/wallets/linked-buy/route.ts");
  const submit = read("src/app/api/wallets/linked-buy/submit/route.ts");
  const status = read("src/app/api/wallets/linked-buy/status/route.ts");
  const at = (src: string, s: string) => src.indexOf(s);
  check("the build asks Relay for Sigma's fee leg, reserving nothing", /providerFor\("RELAY"\)\.build\(intent, decision\.best, \{\s*feeLeg: \{/.test(route) && route.includes("reserveRaw: 0n"));
  check(
    "the fee-leg refusal returns before any binding is signed",
    /const refusal = linkedBuyFeeRefusal\(built\.feeLeg, symbol\);\s*\n\s*if \(refusal\) \{[\s\S]{0,300}?return NextResponse\.json\(\{ error: refusal\.code/.test(route) &&
      at(route, "linkedBuyFeeRefusal(built.feeLeg") < at(route, "signLinkedBuyBinding(")
  );
  check(
    "only the caller's own EXTERNAL Solana row may pay",
    /provider: "EXTERNAL", caip2: caip2For\(SOLANA\), address/.test(route) && /where: \{ userId,/.test(route)
  );
  check("the buyer is both sender and recipient (the stock lands in the paying wallet)", /recipient: address,\s*\n\s*sender: address,/.test(route));
  check("a closed fee treasury refuses before anything is priced", at(route, "feeTreasuryReadiness()") > 0 && at(route, "feeTreasuryReadiness()") < at(route, "routeIntent(intent"));
  const LEDGER = /lockForIntent|availableBalance|postTransfer|crossChainIntent|ledger\/accounts|execution\/settlement|resolveWallet|LEDGER_WALLET_WHERE/;
  for (const [name, src] of [["route", route], ["submit", submit], ["status", status]] as const) {
    check(`the linked-buy ${name} never touches the USD ledger`, !LEDGER.test(src), src.match(LEDGER)?.[0]);
    check(`the linked-buy ${name} writes nothing to the database`, !/\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$transaction|\$executeRaw/.test(src));
  }
  const sendAt = at(submit, "sendRawTransaction(");
  for (const guard of ["b.u !== user.id", "Date.now() > b.x", "messageHashHex(tx.message.serialize()) !== b.h", "linkedSignatureProblem(tx, b.a)", "provider: \"EXTERNAL\""]) {
    check(`/submit checks ${guard} before it broadcasts`, at(submit, guard) > 0 && at(submit, guard) < sendAt);
  }
  check("/submit broadcasts to mainnet only", submit.includes("new Connection(mainnetRpcUrl()") && !/solanaRpcUrl|SOLANA_RPC_URL/.test(submit));

  console.log("source: the screens buy with the trading wallet's engine");
  const order = read("src/lib/wallet/linkedStockOrder.ts");
  const hooks = read("src/lib/wallet/linkedStockBuy.ts");
  check("only a linked Phantom or Backpack takes the linked engine", /active\.kind !== "phantom" && active\.kind !== "backpack"/.test(order) && /return linked \? own : ledger;/.test(hooks));
  check("the linked engine signs for mainnet", order.includes('export const LINKED_STOCK_CHAIN = "solana:mainnet";'));
  check("the hooks read the wallet when the order is placed, not from a render", (hooks.match(/linkedSolana\(getActiveWallets\(\)\.solana\)/g) ?? []).length === 2);
  const tv = read("src/components/launchpad/tradeViewV2/TradeViewV2.tsx");
  const dock = read("src/components/dock/DockSemiExpanded.tsx");
  check("the ticket buys with useStockBuyEngine and shows useStockBalance", tv.includes("const stockEngine = useStockBuyEngine();") && tv.includes("const stockLedger = useStockBalance({ enabled: isStock });"));
  check("the dock's bolt buys with useStockBuyEngine", dock.includes("const stockBuy = useStockBuyEngine();"));
  const directLedgerEngine = execSync(
    `grep -rln "useStockBuy()" src --include=*.tsx --include=*.ts || true`,
    { cwd: join(__dirname, ".."), encoding: "utf8" }
  ).trim().split("\n").filter((f) => f && f !== "src/lib/stocks/useStockBuy.ts");
  check("no screen calls the ledger engine directly any more (only the chooser does)", directLedgerEngine.length === 1 && directLedgerEngine[0] === "src/lib/wallet/linkedStockBuy.ts", directLedgerEngine);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

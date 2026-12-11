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
  // Linked-wallet stock buys, cross-chain buys and withdrawals are decided
  // (own funds, the fee on chain) but come after the fee collection module, in
  // a route BESIDE the ledger rail. The ledger rail itself must never learn
  // the active wallet.
  const railHits = execSync(
    `grep -rlE "activeWallet|externalWallets" src/lib/stocks src/lib/execution src/app/api/intents src/app/api/withdrawals src/components/wallet/WithdrawModal.tsx || true`,
    { cwd: root, encoding: "utf8" }
  ).trim();
  check("the USD-ledger rail (stock buys, cross-chain buys, withdrawals) does not use the active wallet", railHits === "", railHits);

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

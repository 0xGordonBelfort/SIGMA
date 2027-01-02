// A wallet that was made for a model is never taken for the person's own.
//
// The real POST /api/wallets/link and the real Privy kit, with a token this file signs, on a
// pretend Privy and a pretend database; then the same rule on what Privy's hooks give a browser.
//
// Run: npx tsx --tsconfig tsconfig.json src/lib/privy/ownWallets.check.ts

import { createRequire } from "node:module";
import { generateKeyPairSync, sign } from "node:crypto";
import fs from "node:fs";
import { madeAs, ownWallets, type Made } from "@/lib/privy/selectWallet";

let passed = 0;
const failed: string[] = [];
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed.push(what);
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
};
const section = (title: string) => console.log(`\n${title}`);

const MINE = "So11111111111111111111111111111111111111112";
const CLAUDES = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const GROKS = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const BROUGHT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINE_EVM = "0xabcabcabcabcabcabcabcabcabcabcabcabcabca";

/* ───────────── Privy ───────────── */

/** What Privy knows of a wallet. */
type Known = { address: string; chain: "solana" | "ethereum"; index: number; imported?: boolean; since?: number };
let theirs: Known[] = [];
/** Whom their server was asked about, and whether it answers. */
let asked: string[] = [];
let down = false;
/** The wallets a token leaves out: it has a size. */
let leftOut: string[] = [];

const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const url64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
function token(claims: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const body = {
    iss: "privy.io", aud: "app-of-the-check", sub: "did:privy:somebody", iat: now, exp: now + 3600, cr: String(now - 86_400),
    linked_accounts: JSON.stringify([
      { type: "email", address: "somebody@example.com", lv: now },
      ...theirs
        .filter((w) => !leftOut.includes(w.address))
        .map((w) => ({ type: "wallet", id: `id-${w.address.slice(0, 4)}`, address: w.address, chain_type: w.chain, wallet_client_type: "privy", lv: now })),
    ]),
    ...claims,
  };
  const text = `${url64(JSON.stringify({ alg: "ES256", typ: "JWT" }))}.${url64(JSON.stringify(body))}`;
  return `${text}.${url64(sign("sha256", Buffer.from(text), { key: keys.privateKey, dsaEncoding: "ieee-p1363" }))}`;
}

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const at = new URL(input instanceof Request ? input.url : String(input));
  const who = at.pathname.match(/^\/v1\/users\/(.+)$/)?.[1];
  if (at.origin !== "https://privy.test" || !who) throw new Error(`nobody answers at ${at}`);
  asked.push(decodeURIComponent(who));
  if (down) return new Response("{}", { status: 503 });
  return Response.json({
    id: decodeURIComponent(who), created_at: 1, has_accepted_terms: false, is_guest: false, mfa_methods: [],
    linked_accounts: theirs.map((w) => ({
      type: "wallet", id: `id-${w.address.slice(0, 4)}`, address: w.address, chain_type: w.chain, chain_id: "", delegated: false, imported: w.imported ?? false,
      wallet_client: "privy", wallet_client_type: "privy", connector_type: "embedded", recovery_method: "privy-v2", public_key: "", wallet_index: w.index,
      first_verified_at: w.since ?? 1_700_000_000 + w.index, verified_at: 1, latest_verified_at: 1,
    })),
  });
}) as typeof fetch;

/* ───────────── the database ───────────── */

type Row = { id: string; userId: string; caip2: string; chainType: "SOLANA" | "EVM"; address: string; provider: string; privyWalletId: string | null; isPrimary: boolean };
let rows: Row[] = [];
(globalThis as { prisma?: unknown }).prisma = {
  wallet: {
    findMany: async ({ where }: { where: { userId: string; provider: string } }) => rows.filter((r) => r.userId === where.userId && r.provider === where.provider),
    findUnique: async ({ where }: { where: { caip2_address: { caip2: string; address: string } } }) =>
      rows.find((r) => r.caip2 === where.caip2_address.caip2 && r.address === where.caip2_address.address) ?? null,
    create: async ({ data }: { data: Omit<Row, "id"> }) => {
      rows.push({ id: `row-${rows.length}`, ...data });
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(rows.find((r) => r.id === where.id)!, data),
  },
  $executeRaw: async (_text: TemplateStringsArray, userId: string, caip2: string, address: string) => {
    const slot = rows.some((r) => r.userId === userId && r.caip2 === caip2 && r.isPrimary);
    const row = rows.find((r) => r.userId === userId && r.caip2 === caip2 && r.address === address);
    if (row && !slot) row.isPrimary = true;
    return row && !slot ? 1 : 0;
  },
};

process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-of-the-check";
process.env.PRIVY_APP_SECRET = "not-a-secret";
const load = createRequire(__filename);
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
stand("server-only", {});
stand("@/lib/auth", { getCurrentUser: async () => ({ id: "u-me" }) });
// The real kit. Only where its server is, and whose signature it believes, are ours.
const kit = load("@privy-io/node") as typeof import("@privy-io/node");
const believed = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
stand("@privy-io/node", {
  ...kit,
  PrivyClient: class extends kit.PrivyClient {
    constructor(o: ConstructorParameters<typeof kit.PrivyClient>[0]) {
      super({ ...o, apiUrl: "https://privy.test", jwtVerificationKey: believed });
    }
  },
});

const quiet = console.error;
console.error = (...said: unknown[]) => {
  if (!String(said[0]).startsWith("[wallets/link]")) quiet(...said);
};

async function link(idToken = token()): Promise<{ status: number; linked?: string[] }> {
  asked = [];
  const { POST } = load("@/app/api/wallets/link/route") as { POST: (r: Request) => Promise<Response> };
  const res = await POST(new Request("https://sigma.test/api/wallets/link", { method: "POST", body: JSON.stringify({ identityToken: idToken }) }));
  return { status: res.status, ...((await res.json()) as object) };
}
/** The addresses this account has a row for, and the one that is paid and spent from on Solana. */
const mine = () => [...new Set(rows.map((r) => r.address))].sort();
const main = () => rows.find((r) => r.chainType === "SOLANA" && r.isPrimary)?.address ?? null;
const start = (known: Known[], o: { rows?: Row[]; leftOut?: string[] } = {}) => {
  theirs = known;
  rows = o.rows ?? [];
  leftOut = o.leftOut ?? [];
  down = false;
};
const row = (address: string, chainType: "SOLANA" | "EVM", isPrimary = true): Row => ({
  id: `old-${address.slice(0, 5)}`, userId: "u-me", chainType, address, provider: "PRIVY_EMBEDDED", privyWalletId: null, isPrimary,
  caip2: chainType === "SOLANA" ? "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" : "eip155:8453",
});

async function run() {
  const own: Known = { address: MINE, chain: "solana", index: 0 };
  const evm: Known = { address: MINE_EVM, chain: "ethereum", index: 0 };

  section("somebody new, with the two wallets sign-up gives");
  start([own, evm]);
  let got = await link();
  say(got.status === 200 && mine().join() === [MINE_EVM, MINE].sort().join() && main() === MINE, "both are linked, and the Solana one is their main one", { got, rows });
  say(asked.length === 0, "the token was enough: Privy's server wasn't asked", asked);
  got = await link();
  say(got.status === 200 && rows.length > 0 && asked.length === 0, "nor the second time", asked);

  section("a model has a wallet now");
  const claude: Known = { address: CLAUDES, chain: "solana", index: 1 };
  for (const [how, list] of [["behind theirs", [own, claude, evm]], ["ahead of theirs", [claude, own, evm]]] as const) {
    start([...list]);
    got = await link();
    say(got.status === 200 && !mine().includes(CLAUDES) && main() === MINE, `${how} in Privy's list: it gets no row, and theirs is the main one`, { got, rows });
    say(asked.join() === "did:privy:somebody", "…because Privy's own record was asked, once", asked);
  }
  start([claude, own, evm], { rows: [row(MINE, "SOLANA")] });
  await link();
  say(!mine().includes(CLAUDES) && main() === MINE, "with theirs linked long ago it is the same", rows);

  section("two models");
  start([{ address: GROKS, chain: "solana", index: 2 }, claude, own, evm]);
  await link();
  say(mine().join() === [MINE_EVM, MINE].sort().join(), "neither has a row", mine());

  section("a token that leaves a wallet out");
  start([own, claude, evm], { rows: [row(MINE, "SOLANA")], leftOut: [MINE] });
  await link();
  say(asked.length === 1 && !mine().includes(CLAUDES), "it names one Solana wallet, and not the one we know: that is asked about, and isn't taken", { asked, rows });
  start([own, { address: MINE_EVM.toUpperCase().replace("0X", "0x"), chain: "ethereum", index: 0 }], { rows: [row(MINE_EVM, "EVM"), row(MINE, "SOLANA")] });
  await link();
  say(asked.length === 0, "the same address in other letters is the same wallet", asked);

  section("a wallet they brought");
  start([own, { address: BROUGHT, chain: "solana", index: 0, imported: true }, claude, evm]);
  await link();
  say(mine().includes(BROUGHT) && mine().includes(MINE) && !mine().includes(CLAUDES) && main() === MINE, "it is theirs like the one from sign-up, and the model's still isn't", rows);

  section("Privy doesn't answer");
  start([own, claude, evm]);
  down = true;
  got = await link();
  say(got.status === 503 && rows.length === 0, "nobody is guessed at: nothing is linked, and the page asks again", { got, rows });
  down = false;
  got = await link();
  say(got.status === 200 && main() === MINE, "and then it is", rows);

  section("somebody else's token");
  start([own, evm]);
  const other = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const text = token().split(".").slice(0, 2).join(".");
  got = await link(`${text}.${url64(sign("sha256", Buffer.from(text), { key: other.privateKey, dsaEncoding: "ieee-p1363" }))}`);
  say(got.status >= 400 && rows.length === 0, "signed by anybody but Privy, it links nothing", { got, rows });
  got = await link(token({ exp: Math.floor(Date.now() / 1000) - 60 }));
  say(got.status >= 400 && rows.length === 0, "nor does one that has run out", { got, rows });

  section("the one that sets a model up is told both kinds");
  start([claude, own, evm]);
  const { walletsForIdentityToken } = load("@/lib/privy/server") as typeof import("./server");
  const all = await walletsForIdentityToken(token());
  say(all?.own.map((w) => w.address).sort().join() === [MINE_EVM, MINE].sort().join() && all.more.map((w) => w.address).join() === CLAUDES, "theirs, and the ones made beside them", all);
  say(all?.more[0]?.privyWalletId === "id-EPjF" && all.more[0].chainType === "solana" && all.more[0].index === 1, "…with Privy's id and number", all?.more);

  section("in the browser");
  const sol = (address: string) => ({ address, chainType: "solana" as const });
  const on = (address: string, walletIndex: number, more: object = {}) => ({ type: "wallet", address, chainType: "solana", walletClientType: "privy", walletIndex, imported: false, ...more });
  const left = (list: Made[]) => ownWallets(list).map((w) => w.address).join();
  const record = [{ type: "email", address: "somebody@example.com" }, on(MINE, 0), on(CLAUDES, 1)];
  say(left([madeAs(sol(MINE), record, true), madeAs(sol(CLAUDES), record, true)]) === MINE, "theirs is the lowest number");
  say(left([madeAs(sol(CLAUDES), record, true), madeAs(sol(MINE), record, true)]) === MINE, "wherever it stands in the list");
  say(left([madeAs(sol(MINE), undefined, true), madeAs(sol(CLAUDES), undefined, true)]) === MINE, "with no record yet it is the first, which is how the kit sorts them");
  say(left([madeAs(sol(MINE), [on(CLAUDES, 1)], true), madeAs(sol(CLAUDES), [on(CLAUDES, 1)], true)]) === MINE, "nor does a record that only knows the model's turn it around");
  say(
    left([madeAs(sol(CLAUDES), [on(MINE, 0, { firstVerifiedAt: new Date(1) }), on(CLAUDES, 0, { firstVerifiedAt: new Date(2) })], true), madeAs(sol(MINE), [on(MINE, 0, { firstVerifiedAt: new Date(1) }), on(CLAUDES, 0, { firstVerifiedAt: new Date(2) })], true)]) === MINE,
    "two with one number: the older is theirs"
  );
  say(left([madeAs(sol(MINE), record, true), madeAs(sol(BROUGHT), undefined, false), madeAs(sol(CLAUDES), record, true)]) === [MINE, BROUGHT].join(), "a Phantom of theirs stays");
  say(left([madeAs(sol(BROUGHT), [on(BROUGHT, 0, { imported: true })], true), madeAs(sol(MINE), record, true), madeAs(sol(CLAUDES), record, true)]) === [BROUGHT, MINE].join(), "so does a key they brought along");
  const ether = (address: string, walletIndex?: number) => ({ address, chainType: "ethereum" as const, walletClientType: "privy", walletIndex });
  say(left([madeAs(ether("0x2", 1), undefined), madeAs(ether("0x1", 0), undefined), madeAs(sol(MINE), record, true)]) === ["0x1", MINE].join(), "the other kind goes by what its own list says, and each kind for itself");
  say(left([]) === "" && left([madeAs(sol(CLAUDES), undefined, true)]) === CLAUDES, "nobody has none because of it: a kind that has any keeps one");

  section("and nothing goes around it");
  const text2 = (at: string) => fs.readFileSync(at, "utf8");
  const host = text2("src/lib/privy/PrivySdkHost.tsx");
  const server = text2("src/lib/privy/server.ts");
  say(/const all = ownWallets\(\[\.\.\.sol, \.\.\.evm\]\)\.map/.test(host) && /linkedWallets,\n      fundWallet/.test(host) && /\.filter\(\(w\) => linkedWallets\.some\(/.test(host), "the browser's two lists come out of it");
  say(/solanaAddrRef\.current = linkedWallets\.find/.test(host), "the address that is funded too");
  say((server.match(/await client\.users\(\)/g) ?? []).length === 2 && /return ownWallets\(plain \? wallets : await everyWalletOf/.test(server), "the server asks Privy for somebody's wallets in two places, both behind it");
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(`${dir}/${f.name}`) : /\.tsx?$/.test(f.name) && !f.name.includes(".check.") ? [`${dir}/${f.name}`] : []));
  const code = walk("src").map((at) => ({ at, text: text2(at) }));
  const only = (re: RegExp) => code.filter((f) => re.test(f.text)).map((f) => f.at).join();
  say(only(/from ["']@privy-io\/react-auth\/solana["']/) === "src/lib/privy/PrivySdkHost.tsx", "nobody else reads the kit's Solana list", only(/from ["']@privy-io\/react-auth\/solana["']/));
  say(only(/\.users\(\)\s*\./) === "src/lib/privy/server.ts", "nobody else asks Privy who somebody is", only(/\.users\(\)\s*\./));
  say(only(/createAdditional/) === "src/lib/privy/PrivySdkHost.tsx", "and one place makes a wallet beside theirs", only(/createAdditional/));

  console.log(`\n${passed} ok, ${failed.length} failed`);
  if (failed.length) process.exit(1);
}
void run();

// `nice npx tsx --tsconfig tsconfig.json src/lib/payments/routes.check.ts`
// The server's half of a payment out of a wallet: what is asked before it is made, and what
// becomes of one that was made, however late it is claimed and whatever has changed since.
//
// The real routes and the real libraries under them run over a database, a chain and a Stripe
// made up here. Nothing leaves the machine and no table is touched.

import { createRequire } from "node:module";
import { Keypair } from "@solana/web3.js";

let passed = 0;
let failed = 0;
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed++;
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` … ${JSON.stringify(got)}`}\n`);
};

const load = createRequire(__filename);
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
const wallet = () => Keypair.generate().publicKey.toBase58();

// ── a database ──────────────────────────────────────────────────────────────

/* eslint-disable @typescript-eslint/no-explicit-any -- rows of every table, as the routes write them */
type Row = Record<string, any>;
let rows: Record<string, Row[]> = {};
const UNIQUE = ["id", "externalId", "txSignature", "signature"];

const hit = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (v === null || typeof v !== "object") return v === undefined || row[k] === v;
    if (v.in) return v.in.includes(row[k]);
    if (v.equals) return String(row[k]).toLowerCase() === v.equals.toLowerCase();
    // Two columns that are unique together.
    return hit(row, v);
  });

/** As Prisma's own: nothing is done until it is waited for. */
const later = (does: (q: any) => unknown) => (q: any) => {
  const go = async () => does(q);
  return { then: (a: any, b: any) => go().then(a, b), catch: (b: any) => go().catch(b) };
};

function table(name: string) {
  const all = () => (rows[name] ??= []);
  const out = (row: Row | undefined) =>
    row
      ? { ...row, ...(name === "organization" ? { _count: { members: (rows.organizationMember ?? []).filter((m) => m.status === "ACTIVE").length } } : {}) }
      : null;
  const find = (q: any) => all().find((r) => hit(r, q.where));
  const put = (row: Row, data: Row) => {
    for (const [k, v] of Object.entries(data)) row[k] = v?.increment ? row[k] + v.increment : v;
    return out(row);
  };
  const make = (data: Row) => {
    const row = { id: `${name}-${all().length + 1}`, ...data };
    if (all().some((r) => UNIQUE.some((k) => row[k as keyof typeof row] !== undefined && r[k] === row[k as keyof typeof row]))) throw Object.assign(new Error("unique"), { code: "P2002" });
    all().push(row);
    return out(row);
  };
  return {
    findUnique: later((q) => out(find(q))),
    findFirst: later((q) => out(find(q))),
    findMany: later((q) => all().filter((r) => hit(r, q.where)).map(out)),
    count: later((q) => all().filter((r) => hit(r, q.where)).length),
    aggregate: later((q) => ({ _sum: { quantity: all().filter((r) => hit(r, q.where)).reduce((sum, r) => sum + r.quantity, 0) } })),
    create: later((q) => make(q.data)),
    update: later((q) => put(find(q)!, q.data)),
    upsert: later((q) => (find(q) ? put(find(q)!, q.update) : make(q.create))),
    deleteMany: later((q) => void (rows[name] = all().filter((r) => !hit(r, q.where)))),
  };
}
/** A table that refuses to be written to, for one check. */
let broken: string | null = null;
const prisma: any = new Proxy(
  {
    $transaction: async (work: any) => {
      const before = structuredClone(rows);
      try {
        if (!Array.isArray(work)) return await work(prisma);
        const done = [];
        for (const one of work) done.push(await one);
        return done;
      } catch (e) {
        rows = before;
        throw e;
      }
    },
  } as Row,
  {
    get: (own, name: string) =>
      own[name] ?? (name === broken ? { ...table(name), create: later(() => Promise.reject(new Error("the table is away"))) } : table(name)),
  }
);

// ── a chain, a Stripe and an account ────────────────────────────────────────

const [ME, MAKER, TREASURY] = [wallet(), wallet(), wallet()];
let me = { id: "me", email: "me@example.test", embeddedWalletAddress: ME as string | null, walletAddress: null };
let matrixUsd = 18;
let solPerBoost = 0.02;

/** What has been paid: from whom, how much to each, and when. */
const chain = new Map<string, { from: string; to: Record<string, number>; at: number }>();
let silent = false;
const got = (signature: string, from: string, owner: string, atLeast: number) => {
  const paid = chain.get(signature);
  return paid?.from === from && (paid.to[owner] ?? 0) >= atLeast;
};
const cards: any[] = [];

stand("server-only", {});
stand("@prisma/client", { Prisma: { PrismaClientKnownRequestError: class {} } });
stand("@/lib/prisma", { prisma });
stand("@/lib/pgProbe", { pgTableExists: async () => true });
stand("@/lib/auth", { requireUser: async () => me });
stand("@/lib/solana", {
  connection: {
    getParsedTransaction: async (signature: string) => {
      if (silent) throw new Error("no answer");
      const paid = chain.get(signature);
      return paid ? { blockTime: Math.floor(paid.at / 1000) } : null;
    },
  },
  verifyUsdcPayment: async (o: any) => got(o.signature, o.fromWallet, TREASURY, o.expectedUsdc),
  verifyUsdcTransfers: async (signature: string, to: any[], from: string) => to.every((leg) => got(signature, from, leg.ownerAddress, leg.minUsdc)),
  verifySolTransfer: async (o: any) => got(o.signature, o.fromWallet, o.toAddress, Number(o.minLamports)),
});
stand("@/lib/stripe", {
  get SUBSCRIPTION_PRICE_USD() {
    return matrixUsd;
  },
  affiliateCutCents: () => 0,
  matrixPriceId: async () => "price",
  resolvePriceId: () => ({ ok: true, priceId: "price" }),
  stripe: { checkout: { sessions: { create: async (o: any) => (cards.push(o), { url: "https://card.test" }) } } },
});
stand("@/lib/launchpad/boostPricing", {
  ...load("@/lib/launchpad/boostPricing"),
  get SOL_PER_BOOST() {
    return solPerBoost;
  },
});
Object.assign(process.env, { PRIVY_APP_SECRET: "made up here", SOLANA_TREASURY_ADDRESS: TREASURY, NEXT_PUBLIC_USDC_MINT: wallet(), STRIPE_SECRET_KEY: "made up here", NEXT_PUBLIC_APP_URL: "https://app.test" });

/** What the routes log, for whoever has to look into a payment. */
const logged: string[] = [];
console.warn = console.error = (...line: unknown[]) => void logged.push(line.map(String).join(" "));

async function ask(route: string, method: string, body?: object, params: object = {}): Promise<{ status: number; json: any }> {
  const handlers = load(`@/app/api/${route}/route`) as Record<string, (r: Request, c: object) => Promise<Response>>;
  const req = new Request("https://app.test", { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  const res = await handlers[method](req, { params: Promise.resolve(params) });
  return { status: res.status, json: await res.json() };
}

/** Everything as it stands before anybody buys anything. */
function fresh() {
  rows = {
    user: [{ id: "maker", username: "maker", displayName: "Maker", embeddedWalletAddress: MAKER, walletAddress: null, referralCode: "maker-code" }],
    subscription: [{ id: "makers", userId: "maker", kind: "GREEN_MATRIX", status: "ACTIVE", method: "STRIPE" }],
    creatorSubSettings: [{ userId: "maker", enabled: true, priceUsdCents: 500 }],
    organization: [{ id: "org", slug: "acme", ownerId: "me", status: "PENDING_PAYMENT", stripeSubscriptionId: null, currentPeriodEnd: null }],
    organizationMember: [{ status: "ACTIVE" }],
    orgDiscountCode: [{ id: "half", code: "HALF", percentOff: 50, active: true, maxRedemptions: 1, redemptionCount: 0, expiresAt: null }],
  };
  me = { ...me, embeddedWalletAddress: ME };
  matrixUsd = 18;
  solPerBoost = 0.02;
  silent = false;
  logged.length = 0;
  process.env.SOLANA_TREASURY_ADDRESS = TREASURY;
}
const cents = (atomic: number) => atomic / 1_000_000;

// ── the four things that are sold ───────────────────────────────────────────

const ORG = "orgs/[slug]/checkout/usdc";
const CREATOR = "creator-subs/[username]/checkout";
interface Sale {
  what: string;
  terms: () => Promise<{ status: number; json: any }>;
  /** What those terms have the wallet send. */
  sends: (terms: any) => Record<string, number>;
  claim: (signature: string, quote: string | null, referral?: string) => Promise<{ status: number; json: any }>;
  /** What is on the account by now, and whether the first of it is what was paid for. */
  has: () => Row[];
  right: (row: Row) => boolean;
  /** Whatever its price hangs on goes up, and the rest that a sale needs goes away. */
  changes: () => void;
}
const SALES: Sale[] = [
  {
    what: "Matrix",
    terms: () => ask("subscriptions/solana/create", "GET"),
    sends: (t) => ({ [t.destination]: cents(t.amountAtomic) }),
    claim: (signature, quote, referral) => ask("subscriptions/solana/create", "POST", { signature, walletAddress: ME, quote, referral }),
    has: () => rows.payment ?? [],
    right: (row) => row.amountUsdCents === 1_800,
    changes: () => (matrixUsd = 25),
  },
  {
    what: "a creator",
    terms: () => ask(CREATOR, "GET", undefined, { username: "maker" }),
    sends: (t) => Object.fromEntries(t.legs.map((l: any) => [l.destination, cents(l.amountAtomic)])),
    claim: (signature, quote, referral) => ask(CREATOR, "POST", { signature, walletAddress: ME, quote, referral }, { username: "maker" }),
    has: () => rows.creatorSubPayment ?? [],
    right: (row) => row.amountUsdCents === 500,
    changes: () => {
      rows.creatorSubSettings[0] = { userId: "maker", enabled: false, priceUsdCents: 5_000 };
      rows.user[0].embeddedWalletAddress = wallet();
      rows.subscription = [];
    },
  },
  {
    what: "an organization",
    terms: () => ask(ORG, "POST", { discountCode: "HALF" }, { slug: "acme" }),
    sends: (t) => ({ [t.destination]: cents(t.amountAtomic) }),
    claim: (txHash, quote, referral) => ask(ORG, "PATCH", { txHash, quote, referral, discountCode: "HALF" }, { slug: "acme" }),
    has: () => rows.payment ?? [],
    right: (row) => row.amountUsdCents === 5_400,
    changes: () => {
      rows.organizationMember.push({ status: "ACTIVE" });
      rows.orgDiscountCode[0].redemptionCount = 1;
    },
  },
  {
    what: "boosts",
    terms: () => ask("dex/boosts", "POST", { ticker: "$meme", quantity: 50 }),
    sends: (t) => ({ [t.treasury]: t.lamports }),
    claim: (txSignature, quote, referral) => ask("dex/boosts", "POST", { ticker: "OTHER", quantity: 50, txSignature, quote, referral }),
    has: () => rows.dexBoostPurchase ?? [],
    right: (row) => row.ticker === "MEME" && row.quantity === 50 && row.lamports === 1_000_000_000n,
    changes: () => {
      solPerBoost = 0.05;
      process.env.SOLANA_TREASURY_ADDRESS = wallet();
    },
  },
];

/** The wallet sends what it is asked for. */
let payments = 0;
function pay(to: Record<string, number>, from = ME): string {
  const signature = `${++payments}`.padEnd(88, "x");
  chain.set(signature, { from, to, at: Date.now() });
  return signature;
}

/** Everything that is written down. */
const written = () => JSON.stringify(Object.entries(rows).filter(([, all]) => all.length));

const DAY = 24 * 60 * 60 * 1000;
const clock = Date.now;
/** A whole invite link, pasted where a code or an @handle goes. */
const LONG = "https://sigmadex.io/signup?ref=cmb1x2y3z0000abcd1234efgh";

async function main() {
  for (const sale of SALES) {
    fresh();
    const before = written();
    const terms = await sale.terms();
    say(terms.status === 200 && JSON.stringify(terms.json.payFrom) === JSON.stringify([ME]) && typeof terms.json.quote === "string", `${sale.what}: told what it costs and which wallets it is taken from`, terms);
    say(written() === before, `${sale.what}: asking writes nothing`, rows);

    const sent = sale.sends(terms.json);
    const signature = pay(sent);
    sale.changes();
    // A day later, by a window that has a whole link where the referral goes.
    Date.now = () => clock() + DAY;
    const claimed = await sale.claim(signature, terms.json.quote, LONG);
    say(claimed.status === 200 && sale.has().length === 1 && sale.right(sale.has()[0]), `${sale.what}: paid as asked, claimed a day later with everything changed and a referral that is too long: on the account, as it was paid`, { claimed, has: sale.has().map(String) });
    const twice = await sale.claim(signature, terms.json.quote);
    say([200, 409].includes(twice.status) && sale.has().length === 1, `${sale.what}: claimed again: once is all it counts`, twice);
    Date.now = clock;

    // What the terms can't be used for.
    fresh();
    const { quote } = (await sale.terms()).json;
    sale.changes();
    const [body, mac] = quote.split(".");
    const forged = `${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), x: clock() + 9 * DAY })).toString("base64url")}.${mac}`;
    const theirs = me.id;
    me = { ...me, id: "me too" };
    if (sale.what === "an organization") rows.organization[0].ownerId = me.id;
    const others = await sale.claim(pay(sent), quote);
    me = { ...me, id: theirs };
    if (sale.what === "an organization") rows.organization[0].ownerId = me.id;
    const tampered = await sale.claim(pay(sent), forged);
    Date.now = () => clock() + DAY;
    const late = await sale.claim(pay(sent), quote);
    silent = true;
    const unheard = await sale.claim(pay(sent), quote);
    Date.now = clock;
    say([others, tampered, late, unheard].every((r) => r.status !== 200) && sale.has().length === 0, `${sale.what}: somebody else's terms, altered ones, ones paid a day late, and a chain that can't say when: held to today's price`, { others, tampered, late, unheard });

    fresh();
    me = { ...me, embeddedWalletAddress: null };
    const nobody = await sale.terms();
    say(nobody.status === 400 || nobody.json.payFrom?.length === 0, `${sale.what}: an account with no wallet on file is found out before it pays`, nobody);
  }

  // ── the discount code ─────────────────────────────────────────────────────
  {
    const [, , org] = SALES;
    fresh();
    const code = () => rows.orgDiscountCode[0].redemptionCount as number;
    const uses = () => rows.discountRedemption ?? [];
    await org.terms();
    await org.terms();
    say(code() === 0 && uses().length === 0, "a code is not used up by being asked with", code());
    const terms = (await org.terms()).json;
    const signature = pay(org.sends(terms));
    await org.claim(signature, terms.quote);
    say(terms.amountUsd === 54 && code() === 1 && uses().length === 1 && uses()[0].amountOffCents === 5_400 && rows.payment[0].amountUsdCents === 5_400, "it is, once the payment made with it is on the account", { code: code(), uses: uses() });
    await org.claim(signature, terms.quote);
    say(code() === 1 && uses().length === 1, "and once only, however often that is claimed", code());

    fresh();
    broken = "discountRedemption";
    const away = (await org.terms()).json;
    const kept = await org.claim(pay(org.sends(away)), away.quote);
    broken = null;
    say(kept.status === 200 && rows.organization[0].status === "ACTIVE" && code() === 0, "one that can't be counted doesn't stand in the way of what was paid", kept);

    fresh();
    const plain = (await ask(ORG, "POST", {}, { slug: "acme" })).json;
    await ask(ORG, "PATCH", { txHash: pay(org.sends(plain)), quote: plain.quote }, { slug: "acme" });
    say(plain.amountUsd === 108 && code() === 0 && rows.organization[0].status === "ACTIVE", "without a code there is none to count", plain);
  }

  // ── the card took over ────────────────────────────────────────────────────
  {
    const [matrix] = SALES;
    fresh();
    const terms = (await matrix.terms()).json;
    const signature = pay(matrix.sends(terms));
    rows.subscription.push({ id: "card", userId: "me", kind: "GREEN_MATRIX", status: "ACTIVE", method: "STRIPE" });
    const asked = await matrix.terms();
    say(asked.status === 409 && asked.json.error === "ALREADY_SUBSCRIBED", "Matrix: with a card paying for it, nothing is asked for", asked);
    const refused = await matrix.claim(signature, terms.quote);
    say(refused.json.error === "ALREADY_SUBSCRIBED" && matrix.has().length === 0 && logged.some((l) => l.includes(signature)), "Matrix: one already paid is not taken, is written nowhere as if it were, and can be found", { refused, logged });
    rows.subscription.at(-1)!.status = "CANCELED";
    const taken = await matrix.claim(signature, terms.quote);
    say(taken.status === 200 && matrix.has().length === 1, "Matrix: once the card's plan has ended the same payment is", taken);
  }

  // ── refused before it is paid, not after ──────────────────────────────────
  fresh();
  const symbol = await ask("dex/boosts", "POST", { ticker: "A".repeat(33), quantity: 1 });
  const many = await ask("dex/boosts", "POST", { ticker: "A", quantity: 10_001 });
  say(symbol.status === 400 && many.status === 400, "boosts: a symbol or an amount the board won't take is found out before it is paid for", { symbol, many });
  delete process.env.SOLANA_TREASURY_ADDRESS;
  const shut = await SALES[3].terms();
  say(shut.status === 503, "boosts: and so is having nowhere to pay", shut);

  // ── the card pages ────────────────────────────────────────────────────────
  fresh();
  for (const [what, route, params] of [
    ["Matrix by card", "subscriptions/matrix/checkout", {}],
    ["an organization by card", "orgs/[slug]/checkout", { slug: "acme" }],
  ] as const) {
    const opened = await ask(route, "POST", { referral: LONG }, params);
    say(opened.status === 200 && cards.at(-1)?.metadata.purchaseReferrerId === "", `${what}: a referral that is too long counts as none`, opened);
    const wrong = await ask(route, "POST", { referral: "@nobody" }, params);
    say(wrong.json.error === "REFERRAL_INVALID", `${what}: one that could be right and isn't is still said`, wrong);
  }

  say(!process.env.DATABASE_URL, "no database is known here");
  process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
  if (failed) process.exit(1);
}
void main();

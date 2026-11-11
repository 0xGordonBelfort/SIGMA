// verify-viewer-copy — no raw internals reach the client in marketplace copy.
//
// ── WHAT THIS IS ──
// Founder 2026-11-12: "strip the schema text from the server response so it
// can't surface in the Not real data hover with Demo content on — no raw
// internals reaching the client." Every marketplace payload carries `gaps`,
// and each gap's `reason` used to be a developer note (model names, column
// paths, file names, "founder 2026-10-08") with a second developer note,
// `needs`, riding along. Both went to the browser: the SampleChip hover
// printed `field: reason`, and GET /api/marketplace/blockers served the lot
// to anyone. gaps.ts is also imported by a client component, so the strings
// shipped in the JS bundle whatever the routes sent.
//
// The fix is at CONSTRUCTION, the one place every route path goes through:
// `MarketGap` is now `{ field, reason, mocked }`, `reason` is viewer copy
// chosen when the gap is built (gaps.ts `gap()` is the only constructor), and
// the developer prose lives on as source comments, which never ship.
//
// ── WHAT THIS GATE PINS ──
//   §A  the wire type: MarketGap has no `needs`
//   §B  executed: every GAP_* builder, live and sample, returns exactly
//       {field, reason, mocked}, every reason passes the denylist, the field
//       machine codes are unchanged, and the live listings / floor / offers
//       copy never claims "sample"
//   §C  executed: GET /api/marketplace/blockers serves no `needs` and every
//       string in its body passes the denylist
//   §D  the other server prose: buy refusals (prose only, no `CODE:` prefix),
//       explore and analytics subtitles, route messages
//   §E  static: no gap is built outside gaps.ts, nothing reads or writes
//       `needs`, the SampleChip hover never prints `g.field`, and the client's
//       sample-mode hover copy passes the denylist
//   §G  executed: the offers route's GET and POST with Demo off carry no
//       "Offers are a preview", no mocked=true, no source "mock", and the
//       offers gap reads "Offers aren't live yet."; with Demo on the sample
//       treatment is unchanged (founder 2026-11-12)
//   §H  the collection create / mint / render routes (founder 2026-11-12,
//       the routes PR 65 left out): every prose literal under
//       src/app/api/collections + the mint adapter passes the denylist; no
//       response carries raw exception text (`.message`, `msg`, `.reasons`,
//       `.stack`); executed: the adapter's readiness reasons, POST
//       /api/collections (CHAIN_NOT_READY, Solana-off, DB failure), and the
//       render route's POST failure and GET `lastError` — each sends viewer
//       copy while the server log keeps the internal detail
//   §I  the client side of the same routes: the /create console,
//       CreateCollectionModal, CollectionChainPanel, PublicMintButton,
//       MintedItemGrid, CollectionItemGrid, CollectionRenderPanel and
//       nftCoreClient never print an `error` code or a raw thrown message —
//       they go through viewerError.ts (executed: a code-only body and a raw
//       Error both come out as viewer copy); every NftPathError message is a
//       denylist-clean literal
//   §J  executed: getMarketItems against an in-memory prisma — a collection
//       with no GeneratedItem rows and N confirmed Mint rows answers N items,
//       source "db", named "<its name> #…" (not the empty answer that let the
//       page show another collection's fixture grid under its header); the
//       GeneratedItem path is unchanged when rows exist (founder 2026-11-12)
//   §K  executed: getMarketHoldings against an in-memory prisma — a Solana
//       mint-path piece (Mint.itemIndex, no GeneratedItem pool) is one row in
//       its holder's drawer, the grid's own card, no itemOwnership gap, and
//       the profile row links through collectionHref; an EVM legacy piece
//       (tokenId only) is still the generated item; a placed piece with no
//       item match is built from the mint record; a mint with neither index
//       nor tokenId is counted, not rendered (founder 2026-11-12)
//   §F  self-test: the denylist catches the OLD copy, and passes plain words
//       like "USD", "NFT", "404", "@handles" — so it can neither silently pass
//       everything nor block the copy it is meant to allow
//
// Static checks read comment-stripped source, so a comment can never satisfy
// a check — and the developer notes that moved INTO comments are, correctly,
// invisible to the denylist. A deliberate change to any pinned shape makes
// this gate fail by design and needs updating here on purpose.
//
//   npm run verify:viewer-copy

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = join(__dirname, "..");

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passes += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}
function section(title: string) {
  console.log(`\n${title}`);
}

const missing = new Set<string>();
function read(rel: string): string {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) {
    missing.add(rel);
    return "";
  }
  return stripComments(readFileSync(abs, "utf8"), rel);
}
function walk(rel: string, out: string[] = []): string[] {
  if (!existsSync(join(ROOT, rel))) {
    missing.add(rel);
    return out;
  }
  for (const name of readdirSync(join(ROOT, rel))) {
    const r = `${rel}/${name}`;
    if (statSync(join(ROOT, r)).isDirectory()) walk(r, out);
    else if (/\.(tsx?|mjs|js)$/.test(name)) out.push(r);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────
// THE DENYLIST
//
// WORDS: data-model, infrastructure and process vocabulary a viewer has no use
// for. "usdc" is banned on purpose: the display fiction is USD, and the hidden
// USD→USDC leg must never be named. "env" / "das" / "pda" are whole words only.
//
// SHAPES: `GAP_` registry names, file names (`.ts` / `.tsx`), backticks
// (code formatting), `Model.camelField` paths, bare camelCase identifiers, and
// all-caps shouting of 5+ letters (the old notes' "NOTHING LINKS A MINT…").
//
// §H added the deploy / chain-plumbing vocabulary the collection routes used
// to send: npm, rpc, mpl-core, uri, plugin, delegate, cluster, provisioned,
// configured, deployer, update authority, royalty config; env-var shapes
// (`SOLANA_RPC_URL`), repo paths (`contracts/evm/…`, `src/…`, `/api/…`,
// `.sol`) and raw exception markers (`Error:`, `P2002`, "Unique constraint",
// "Blockhash", "does not exist" from Postgres, "ENOENT"/"ECONNREFUSED").
const DENY_WORDS =
  /\b(model|schema|column|table|prisma|postgres|generateditem|traitlayer|traitvalue|tokenlaunch|markettoken|mint rows?|route|env|indexer|registry|aggregate|synthesi[sz]ed|fixture|adapter|usdc|helius|das|pda|erc-\d+|seaport|claude|founder|phase[- ]\d|npm|rpc|mpl-core|bubblegum|uri|plugin|delegate|cluster|provisioned|configured|deployer|update authority|royalty config|unique constraint|blockhash|relation|enoent|econnrefused|undefined|null)\b/i;
const DENY_SHAPES =
  /GAP_|\.tsx?\b|\.sol\b|`|\b[A-Z][a-z]+[A-Z]?\w*\.[a-z]\w*[A-Z]\w*\b|\b[a-z]+[A-Z][A-Za-z]*\b|\b[A-Z]{5,}\b|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b|\b(?:src|contracts|programs|scripts)\/|\/api\/|\b\w*Error:|\bP\d{4}\b/;

/** The old `quote.refusal` shape was "CODE: prose"; the code is a machine
 *  value and the client already has it as `refusalCode` where it needs it. */
const REFUSAL_PREFIX = /^[A-Z0-9_]{3,}:/;

/** The first denylist hit in `s`, or null when it is clean viewer copy. */
function denied(s: string): string | null {
  const w = DENY_WORDS.exec(s);
  if (w) return w[0];
  const p = DENY_SHAPES.exec(s);
  if (p) return p[0];
  return null;
}

/** Check a batch of strings; one line per batch, every offender listed. */
function checkCopy(name: string, strings: Iterable<string>) {
  const list = [...new Set(strings)];
  const bad = list
    .map((s) => ({ s, hit: denied(s) }))
    .filter((x) => x.hit !== null)
    .map((x) => `[${x.hit}] ${JSON.stringify(x.s)}`);
  check(`${name} (${list.length} strings)`, list.length > 0 && bad.length === 0, bad.length ? bad.join("\n      ") : "no strings found");
}

/** Every string literal in comment-stripped source, in order. Template
 *  literals contribute their static text with each `${…}` replaced by "0". */
function stringLiterals(src: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = "";
      while (j < src.length && src[j] !== c && src[j] !== "\n") {
        if (src[j] === "\\") {
          s += src[j + 1] ?? "";
          j += 2;
        } else s += src[j++];
      }
      out.push(s);
      i = j + 1;
    } else if (c === "`") {
      let j = i + 1;
      let s = "";
      while (j < src.length && src[j] !== "`") {
        if (src[j] === "\\") {
          s += src[j + 1] ?? "";
          j += 2;
        } else if (src[j] === "$" && src[j + 1] === "{") {
          let depth = 1;
          j += 2;
          while (j < src.length && depth > 0) {
            if (src[j] === "{") depth++;
            else if (src[j] === "}") depth--;
            j++;
          }
          s += "0";
        } else s += src[j++];
      }
      out.push(s);
      i = j + 1;
    } else i++;
  }
  return out;
}

/** Prose, as opposed to codes, keys, class names and import paths. */
const isProse = (s: string) => /[a-z]/.test(s) && (s.match(/ /g) ?? []).length >= 2 && !/^[\w@./-]+$/.test(s);

/** The text of the balanced (…) call starting at `open` (the index of "("). */
function callArgs(src: string, open: number): string {
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === "(") depth++;
    else if (src[j] === ")" && --depth === 0) return src.slice(open + 1, j);
  }
  return src.slice(open + 1);
}

/** `src` with the argument text of every call matching `callee` (a global
 *  regex ending in "(") blanked out. */
function withoutCalls(src: string, callee: RegExp): string {
  let out = "";
  let last = 0;
  for (const m of src.matchAll(callee)) {
    if (m.index! < last) continue;
    const open = m.index! + m[0].length - 1;
    const args = callArgs(src, open);
    out += src.slice(last, open + 1);
    last = open + 1 + args.length;
  }
  return out + src.slice(last);
}

/** Every string value in a JSON-shaped value, recursively. */
function jsonStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => jsonStrings(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => jsonStrings(x, out));
  return out;
}

/** Every key in a JSON-shaped value, recursively. */
function jsonKeys(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => jsonKeys(x, out));
  else if (v && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      jsonKeys(x, out);
    }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────
section("§F  Self-test: the denylist bites, and lets plain copy through");
{
  const OLD = [
    // GAP_LISTINGS reason as it stood at b6c62f01.
    "There is no Listing model. The NFT schema is a MINTING schema",
    "A floor price is the cheapest ACTIVE listing. With no Listing model",
    "Collection.royaltyBps exists since 2026-11-09",
    "The 404 swap leg is ESCROW-BASED (founder 2026-10-08)",
    "resolveWalletIdentities gates its input on a base58 regex",
    "See GAP_OFFERS and GAP_NFT_SETTLEMENT.",
    "Offers cannot be accepted yet: there is no USDC escrow behind an offer",
    "Sorting by last sale needs a secondary-sale table, which does not exist yet.",
    "Ranked by GeneratedItem.rarityRank, lowest first.",
    "Wallets that minted, from Mint.ownerWallet.",
    "The peg is computed in src/lib/marketplace/peg.ts",
    // §H: the collection create / mint copy as it stood at a5ee5025.
    "SOLANA_RPC_URL is not configured, so the server cannot verify a Solana collection.",
    "The contract exists (contracts/evm/SigmaNFTCollection.sol); deploy it with",
    "deploy it with `npm run deploy:evm:nft -- --execute` and record the address",
    "Deploying an ERC-721 needs a funded key on this chain",
    "No mint adapter for Polygon.",
    "Collections aren't provisioned yet.",
    "That address is not an mpl-core asset.",
    "The royalty config does not name Sigma's treasury.",
    "Public minting is not configured on this deployment.",
    "the plugin's creators are not exactly the RoyaltyConfig PDA at 100%",
    "Unique constraint failed on the fields: (`slug`)",
    "Error: failed to send transaction: Transaction simulation failed: Blockhash not found",
    "Invalid prisma.renderJob.create() invocation: relation does not exist",
    "RPC_NOT_CONFIGURED",
  ];
  const leaked = OLD.filter((s) => denied(s) === null);
  check(
    "the OLD copy (GAP_LISTINGS \"There is no Listing model. The NFT schema is a MINTING schema\" and 10 more) is caught",
    leaked.length === 0,
    `not caught: ${leaked.map((s) => JSON.stringify(s)).join(", ")}`
  );
  const OK = [
    "USD paid to mint from this drop, per day.",
    "NFT marketplace fees haven't been announced yet.",
    "This collection isn't paired with a 404 token yet.",
    "Ethereum and Robinhood holders show as wallet addresses, not @handles, for now.",
    "Couldn't load mint volume right now — this isn't $0. Try again shortly.",
    "Price history beyond 24 hours isn't available yet.",
    // §H's new copy, so the extended denylist cannot block it.
    "Creating collections on this chain isn't available yet.",
    "Minting isn't available right now — try again shortly.",
    "This mint couldn't be confirmed — try again shortly.",
    "Couldn't start the render — try again shortly.",
    "That collection's royalties go to a wallet that isn't yours.",
  ];
  check(
    "the refusal-prefix pattern catches the OLD `CODE: prose` shape",
    REFUSAL_PREFIX.test("LISTINGS_UNAVAILABLE: Could not check whether this item is listed.") &&
      !REFUSAL_PREFIX.test("NFT buying isn't live yet. Nothing was charged.")
  );
  const blocked = OK.map((s) => ({ s, hit: denied(s) })).filter((x) => x.hit !== null);
  check(
    "plain viewer copy (USD, NFT, 404, @handles, Robinhood, $0, 24 hours) passes",
    blocked.length === 0,
    blocked.map((x) => `[${x.hit}] ${JSON.stringify(x.s)}`).join("\n      ")
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§A  The wire type carries no developer notes");
{
  const types = read("src/lib/marketplace/types.ts");
  const m = /export interface MarketGap\s*\{([\s\S]*?)\n\}/.exec(types);
  const body = m?.[1] ?? "";
  check("MarketGap is declared in types.ts", !!m, "expected `export interface MarketGap { … }`");
  check("MarketGap has no `needs`", !!m && !/\bneeds\??\s*:/.test(body), body.trim());
  const keys = [...body.matchAll(/^\s*(\w+)\??\s*:/gm)].map((k) => k[1]).sort();
  check(
    "MarketGap is exactly { field, reason, mocked }",
    keys.join(",") === "field,mocked,reason",
    `keys: ${keys.join(", ")}`
  );
}

// ─────────────────────────────────────────────────────────────────────────
/** The field machine codes as they stood before the copy change. Routes branch
 *  on some of these (holders/route.ts on "holdersRead") and the client looks
 *  gaps up by field, so renaming one is a behaviour change, not a copy change. */
const FIELD_CODES: Record<string, string> = {
  GAP_LISTINGS: "listings",
  GAP_SECONDARY_SALES: "secondarySales",
  GAP_OFFERS: "offers",
  GAP_TRANSFERS: "transfers",
  GAP_FLOOR: "floorUsd",
  GAP_ROYALTY: "royaltyPct",
  GAP_ITEM_MINT_LINK: "itemOwnership",
  // Added 2026-11-12 on purpose: a minted-only collection has no rarity, and
  // the items page says so (the client disables the rarity sorts by it).
  GAP_RARITY: "rarity",
  GAP_404_PEG: "peggedToken",
  GAP_404_ESCROW: "escrow404",
  GAP_TOKEN_FDV: "fdvUsd",
  GAP_TOKEN_CHANGE_7D: "change7dPct",
  GAP_TOKEN_VERIFIED: "peggedTokenVerified",
  GAP_NFT_SETTLEMENT: "nftSettlement",
  GAP_CATEGORY: "category",
  GAP_COLLECTION_SOCIALS: "socials",
  GAP_PORTFOLIO_BREADTH: "portfolioBreadth",
  GAP_NFT_CHAT_ROOM: "collectionChatRoom",
  GAP_AUCTION_COLLECTION_LINK: "auctionCollectionLink",
  GAP_AIRDROP_DISTINCTION: "activityAirdrop",
  GAP_NFT_FEE_MODEL: "nftFeeModel",
  GAP_PRICE_SNAPSHOTS: "priceHistory",
  GAP_EVM_WALLET_IDENTITY: "evmWalletIdentity",
  GAP_HOLDERS_READ: "holdersRead",
  GAP_HOLDINGS_DEGRADED_READ: "holdingsReadDegraded",
};

async function sectionB() {
  section("§B  Every gap builder, executed: viewer copy only");
  const G = (await import("../src/lib/marketplace/gaps")) as unknown as Record<string, unknown> & {
    ALL_GAPS: { field: string; reason: string; mocked: boolean }[];
  };
  type Gap = { field: string; reason: string; mocked: boolean };
  const builders = Object.entries(G).filter(
    ([k, v]) => k.startsWith("GAP_") && typeof v === "function"
  ) as [string, (a?: unknown) => Gap][];
  const all: { name: string; g: Gap }[] = [];
  for (const [k, f] of builders) {
    if (k === "GAP_ANALYTICS_READ") all.push({ name: `${k}("mint volume")`, g: f("mint volume") });
    else for (const m of [false, true]) all.push({ name: `${k}(${m})`, g: f(m) });
  }
  G.ALL_GAPS.forEach((g, i) => all.push({ name: `ALL_GAPS[${i}]`, g }));

  check(
    `gaps.ts exports the GAP_* builders (${builders.length})`,
    builders.length >= Object.keys(FIELD_CODES).length + 1
  );
  const unexpected = builders
    .map(([k]) => k)
    .filter((k) => k !== "GAP_ANALYTICS_READ" && !(k in FIELD_CODES));
  check(
    "every exported builder has a pinned field code (a new one is added here on purpose)",
    unexpected.length === 0,
    `unpinned: ${unexpected.join(", ")}`
  );

  const badKeys = all.filter(({ g }) => Object.keys(g).sort().join(",") !== "field,mocked,reason");
  check(
    `every gap is exactly { field, reason, mocked } (${all.length} built)`,
    badKeys.length === 0,
    badKeys.map(({ name, g }) => `${name}: ${Object.keys(g).join(", ")}`).join("\n      ")
  );

  const renamed: string[] = [];
  for (const [k, f] of builders) {
    const want = k === "GAP_ANALYTICS_READ" ? "analyticsRead:mint volume" : FIELD_CODES[k];
    if (!want) continue;
    const got = (k === "GAP_ANALYTICS_READ" ? f("mint volume") : f(false)).field;
    if (got !== want) renamed.push(`${k}: "${got}" (was "${want}")`);
  }
  check("field machine codes are unchanged", renamed.length === 0, renamed.join("\n      "));

  const mockedWrong = builders
    .filter(([k]) => k !== "GAP_ANALYTICS_READ")
    .filter(([, f]) => f(false).mocked !== false || f(true).mocked !== true)
    .map(([k]) => k);
  check("`mocked` follows the argument", mockedWrong.length === 0, mockedWrong.join(", "));

  checkCopy("every gap reason passes the denylist", all.map(({ g }) => g.reason));

  const liveSample = ["GAP_LISTINGS", "GAP_FLOOR", "GAP_OFFERS"].filter((k) => {
    const f = G[k] as ((m: boolean) => Gap) | undefined;
    return !f || /sample/i.test(f(false).reason);
  });
  check(
    "with Demo OFF, the listings / floor / offers copy never claims \"sample\"",
    liveSample.length === 0,
    liveSample.map((k) => `${k}(false): ${JSON.stringify((G[k] as (m: boolean) => Gap)?.(false).reason)}`).join("\n      ")
  );
  const sampleOnly = ["GAP_LISTINGS", "GAP_FLOOR", "GAP_OFFERS", "GAP_404_PEG"].filter((k) => {
    const f = G[k] as ((m: boolean) => Gap) | undefined;
    return !f || f(true).reason === f(false).reason;
  });
  check(
    "…and with Demo ON (mocked) they say what is a sample, in their own words",
    sampleOnly.length === 0,
    `same copy live and sample: ${sampleOnly.join(", ")}`
  );

  const allFields = new Set(G.ALL_GAPS.map((g) => g.field));
  const readFailures = ["holdersRead", "holdingsReadDegraded"].filter((f) => allFields.has(f));
  check(
    "ALL_GAPS lists capabilities, not read failures",
    readFailures.length === 0 && ![...allFields].some((f) => f.startsWith("analyticsRead:")),
    readFailures.join(", ")
  );
}

// ─────────────────────────────────────────────────────────────────────────
async function sectionC() {
  section("§C  GET /api/marketplace/blockers, executed");
  const route = await import("../src/app/api/marketplace/blockers/route");
  const res = await route.GET();
  check("the route answers 200", res.status === 200, `status ${res.status}`);
  const body = (await res.json()) as {
    blockers?: unknown[];
    groups?: { title: string; blurb: string; blockers: unknown[] }[];
  };
  const keys = new Set(jsonKeys(body));
  check("the body has no `needs` key anywhere", !keys.has("needs"), [...keys].join(", "));
  check(
    "it still serves the registry and its themes",
    Array.isArray(body.blockers) && body.blockers.length > 0 && Array.isArray(body.groups) && body.groups.length > 0
  );
  // `field` is a machine code (camelCase by design, never shown), so it is the
  // one string value the denylist does not read.
  const withoutFields = JSON.parse(JSON.stringify(body), (k, v) => (k === "field" ? undefined : v));
  checkCopy("every string in the body (field codes aside) passes the denylist", jsonStrings(withoutFields));
}

// ─────────────────────────────────────────────────────────────────────────
async function sectionD() {
  section("§D  Other server prose: refusals, subtitles, route messages");
  const C = await import("../src/lib/marketplace/copy");
  const refusals = Object.values(C.REFUSAL_PROSE);
  checkCopy("buy refusals pass the denylist", refusals);
  const prefixed = refusals.filter((s) => REFUSAL_PREFIX.test(s));
  check("no refusal carries a `CODE:` prefix", prefixed.length === 0, prefixed.join("\n      "));
  checkCopy("explore rail subtitles pass the denylist", [
    ...Object.values(C.EXPLORE_SUBTITLES),
    C.exploreAttributionNote(3, 9),
  ]);
  checkCopy("analytics series subtitles pass the denylist", Object.values(C.ANALYTICS_SUBTITLES));
  checkCopy("route and loader messages pass the denylist", Object.values(C.ROUTE_MESSAGES));

  const purchase = read("src/lib/marketplace/purchase.ts");
  check(
    "purchase.ts sends refusals as prose: refusalText returns REFUSAL_PROSE[code] alone",
    /function refusalText\(code: BuyRefusalCode\): string \{\s*return REFUSAL_PROSE\[code\];\s*\}/.test(purchase) &&
      !/\$\{code\}\s*:/.test(purchase),
    "expected `function refusalText(code: BuyRefusalCode): string { return REFUSAL_PROSE[code]; }`"
  );
  check(
    "purchase.ts takes REFUSAL_PROSE from copy.ts (no second copy of the prose)",
    /import \{ REFUSAL_PROSE \} from "\.\/copy";/.test(purchase) && !/REFUSAL_PROSE\s*[:=][^=]/.test(purchase.replace(/import[^;]*;/g, ""))
  );

  // explore.ts and analytics.ts put rail / series subtitles on the wire: a
  // developer string written back into either (say "…the ranks are real
  // (GeneratedItem.rarityRank).") must fail here, not ship. (A scan of EVERY
  // file under src/lib/marketplace + src/app/api/marketplace was tried; it
  // also reads the request-validation 400 messages of the activity / analytics
  // / explore / holders / holdings routes, which are a separate pass.)
  const ROUTES = [
    "src/app/api/marketplace/collections/[key]/items/route.ts",
    "src/app/api/marketplace/collections/[key]/offers/route.ts",
    "src/app/api/marketplace/collections/[key]/buy/route.ts",
    "src/lib/marketplace/offers.ts",
    "src/lib/marketplace/explore.ts",
    "src/lib/marketplace/analytics.ts",
  ];
  // Raw SQL text is sent to Postgres, never to the client.
  const isSql = (s: string) => /^\s*(?:SELECT|WITH|INSERT|UPDATE)\b/.test(s);
  for (const r of ROUTES) {
    // Arguments to console.* and to buy/route.ts failedQuote() are server-log
    // text: failedQuote logs its `cause` and never serialises it (pinned
    // below), so those literals are not viewer copy.
    const prose = stringLiterals(withoutCalls(read(r), /\b(?:console\.\w+|failedQuote)\(/g))
      .filter(isProse)
      .filter((s) => !isSql(s));
    if (prose.length === 0) check(`${r}: string literals (none are prose)`, true);
    else checkCopy(`${r}: prose literals pass the denylist`, prose);
  }
  {
    const buy = read("src/app/api/marketplace/collections/[key]/buy/route.ts");
    const fq = /function failedQuote\([^)]*\)\s*\{([\s\S]*?)\n\}/.exec(buy)?.[1] ?? "";
    const payload = /const payload: QuotePayload = \{([\s\S]*?)\};/.exec(fq)?.[1] ?? "";
    check(
      "buy route: failedQuote logs its cause and sends ROUTE_MESSAGES.quoteFailed, never the cause",
      /console\.error\([^)]*\bcause\)/.test(fq) &&
        /message: ROUTE_MESSAGES\.quoteFailed,/.test(payload) &&
        !/\bcause\b/.test(payload),
      "expected failedQuote's payload to carry ROUTE_MESSAGES.quoteFailed and no `cause`"
    );
  }
  {
    // The subtitles must COME from copy.ts (which §D checks above), so a
    // template literal or concatenation that slips past the literal scan
    // still cannot carry a fresh developer string.
    const explore = read("src/lib/marketplace/explore.ts");
    const usedKeys = new Set([...explore.matchAll(/EXPLORE_SUBTITLES\.(\w+)/g)].map((m) => m[1]));
    const missingKeys = Object.keys(C.EXPLORE_SUBTITLES).filter((k) => !usedKeys.has(k));
    check(
      "explore.ts takes every rail subtitle from EXPLORE_SUBTITLES / exploreAttributionNote (copy.ts)",
      /import \{[^}]*\bEXPLORE_SUBTITLES\b[^}]*\bexploreAttributionNote\b[^}]*\} from "\.\/copy";/.test(explore) &&
        /exploreAttributionNote\(/.test(explore.replace(/import[^;]*;/g, "")) &&
        missingKeys.length === 0,
      missingKeys.length ? `unused keys: ${missingKeys.join(", ")}` : "expected the copy.ts import"
    );
    const analytics = read("src/lib/marketplace/analytics.ts");
    const subtitles = [...analytics.matchAll(/\bsubtitle\s*:\s*([^,\n]+)/g)].map((m) => m[1].trim());
    const stray = subtitles.filter((v) => !/^ANALYTICS_SUBTITLES\.\w+$/.test(v));
    check(
      `analytics.ts takes every series subtitle from ANALYTICS_SUBTITLES (${subtitles.length})`,
      /import \{ ANALYTICS_SUBTITLES \} from "\.\/copy";/.test(analytics) &&
        subtitles.length >= Object.keys(C.ANALYTICS_SUBTITLES).length &&
        stray.length === 0,
      stray.length ? `stray subtitles: ${stray.join(" | ")}` : "expected the copy.ts import"
    );
  }
  const items = read("src/app/api/marketplace/collections/[key]/items/route.ts");
  check(
    "items route: SORT_UNAVAILABLE messages come from ROUTE_MESSAGES",
    /ROUTE_MESSAGES\.sortLastSaleUnavailable/.test(items) && /ROUTE_MESSAGES\.sortTransferredUnavailable/.test(items)
  );
  check(
    "offers route: the DELETE not-found message comes from ROUTE_MESSAGES",
    /ROUTE_MESSAGES\.offerNotFound/.test(read("src/app/api/marketplace/collections/[key]/offers/route.ts"))
  );
}

// ─────────────────────────────────────────────────────────────────────────
function sectionE() {
  section("§E  Static: one constructor, no `needs`, a clean hover");
  {
    const files = [...walk("src/lib/marketplace"), ...walk("src/app/api/marketplace")].filter(
      (f) => f !== "src/lib/marketplace/gaps.ts"
    );
    const hits: string[] = [];
    for (const f of files) {
      read(f)
        .split("\n")
        .forEach((l, i) => {
          // The interface's own `reason: string;` declares, it does not build.
          if (f === "src/lib/marketplace/types.ts" && /^\s*reason: string;\s*$/.test(l)) return;
          if (/\breason\s*:/.test(l)) hits.push(`${f}:${i + 1}  ${l.trim()}`);
        });
    }
    check(
      "no `reason:` is written under src/lib/marketplace or src/app/api/marketplace outside gaps.ts",
      hits.length === 0,
      hits.join("\n      ")
    );
    const gaps = read("src/lib/marketplace/gaps.ts");
    check(
      "gaps.ts writes `reason:` once, inside gap()",
      (gaps.match(/\breason\s*:/g) ?? []).length === 1 &&
        /export function gap\([\s\S]*?\{\s*field: g\.field,\s*reason: mocked && g\.sample \? g\.sample : g\.live,\s*mocked,\s*\};\s*\}/.test(gaps),
      "expected the single `reason: mocked && g.sample ? g.sample : g.live` in gap()"
    );
  }
  {
    const files = [
      ...walk("src/lib/marketplace"),
      ...walk("src/app/preview"),
      ...walk("src/components/dock"),
      ...walk("src/app/api/marketplace"),
    ];
    const hits: string[] = [];
    for (const f of files) {
      read(f)
        .split("\n")
        .forEach((l, i) => {
          if (/\.needs\b|\bneeds\s*:/.test(l)) hits.push(`${f}:${i + 1}  ${l.trim()}`);
        });
    }
    check("nothing reads or writes a gap's `needs`", hits.length === 0, hits.join("\n      "));
  }
  const client = read("src/app/preview/CollectionPreviewClient.tsx");
  {
    const start = client.indexOf("function SampleChip(");
    const next = client.indexOf("\nfunction ", start + 1);
    const body = start >= 0 ? client.slice(start, next > start ? next : undefined) : "";
    check("SampleChip is found", body.length > 0);
    check("the SampleChip hover never prints `g.field`", body.length > 0 && !/\.field\b/.test(body), "SampleChip reads a gap's field");
    check(
      "…and builds it from the gaps' viewer copy alone",
      /\[\.\.\.new Set\(gaps\.map\(\(g\) => g\.reason\)\)\]\.join\("\\n\\n"\)/.test(body)
    );
  }
  {
    const reasons: string[] = [];
    const fields: string[] = [];
    for (const m of client.matchAll(/\bFIXTURE_GAP\(/g)) {
      const args = callArgs(client, m.index! + "FIXTURE_GAP".length);
      if (/^\s*field\s*:/.test(args) || /^\s*field: string/.test(args)) continue;
      const lits = stringLiterals(args);
      if (lits.length < 2) continue;
      fields.push(lits[0]);
      reasons.push(lits.slice(1).join(""));
    }
    check(`the client's sample gaps are found (${reasons.length})`, reasons.length >= 5);
    checkCopy("the client's sample gap reasons (FIXTURE_GAP) pass the denylist", reasons);
    const notes = [
      ...[...client.matchAll(/<SampleChip\b[^>]*?\bnote="([^"]*)"/g)].map((m) => m[1]),
      ...stringLiterals(/const PRO_CHART_NOTE =([\s\S]*?);/.exec(client)?.[1] ?? ""),
    ];
    checkCopy("the SampleChip literal notes and PRO_CHART_NOTE pass the denylist", notes);
  }
  {
    const dock = read("src/components/dock/DockNftSemiView.tsx");
    const reasons = [...dock.matchAll(/\breason\s*:\s*((?:"(?:[^"\\]|\\.)*"\s*\+?\s*)+)/g)].map((m) =>
      stringLiterals(m[1]).join("")
    );
    checkCopy("DockNftSemiView's sample gap reasons pass the denylist", reasons);
  }
}


// ─────────────────────────────────────────────────────────────────────────
// §H: the collection create / mint / render routes. Runs before §G; its
// require-cache stubs are replaced by §G's own before the offers route loads.
const COLLECTION_FILES = () => [
  ...walk("src/app/api/collections"),
  "src/app/api/mint/chains/route.ts",
  "src/lib/mint/adapter.ts",
  "src/lib/mint/viewerCopy.ts",
  "src/lib/mint/traits/generate.ts",
];

async function sectionH() {
  section("§H  Collection create / mint / render routes: viewer copy only");
  const isSql = (s: string) => /^\s*(?:SELECT|WITH|INSERT|UPDATE)\b/.test(s);

  // ── static: prose literals, and no raw exception text in a response ──
  for (const r of COLLECTION_FILES()) {
    const src = read(r);
    const prose = stringLiterals(withoutCalls(src, /\bconsole\.\w+\(/g))
      .filter(isProse)
      .filter((x) => !isSql(x));
    if (prose.length === 0) check(`${r}: string literals (none are prose)`, true);
    else checkCopy(`${r}: prose literals pass the denylist`, prose);
  }
  {
    const RAW = /\.message\b|\bmsg\b|\.reasons\b|\.stack\b|String\(\s*(?:e|err|error)\s*\)|\bdetail\s*:\s*(?:e|err)\b/;
    const hits: string[] = [];
    for (const r of walk("src/app/api/collections")) {
      const src = read(r);
      for (const m of src.matchAll(/\bNextResponse\.json\(/g)) {
        const args = callArgs(src, m.index! + m[0].length - 1);
        // generate/route.ts passes the trait engine's `result.detail`, which
        // generate.ts writes for the creator (its literals are scanned above).
        if (RAW.test(args)) hits.push(`${r}: ${args.replace(/\s+/g, " ").slice(0, 160)}`);
      }
    }
    check(
      "no collection route response carries raw exception text (.message / msg / .reasons / .stack / String(err))",
      hits.length === 0,
      hits.join("\n      ")
    );
    const submit = read("src/app/api/collections/[id]/mint/submit/route.ts");
    check(
      "mint/submit: a failed send is logged with its raw text and answers SEND_FAILED with fixed copy",
      /console\.error\("\[collections\/mint\/submit\] send failed:", msg\)/.test(submit) &&
        /\{ error: "SEND_FAILED", message: "This mint couldn't be confirmed — try again shortly\." \}/.test(submit),
      "expected the console.error of `msg` and the fixed SEND_FAILED message"
    );
    const codeOnly: string[] = [];
    for (const r of walk("src/app/api/collections")) {
      for (const m of read(r).matchAll(/\{\s*error:\s*"((?:RPC|TREASURY)_NOT_CONFIGURED|NOT_A_COLLECTION|WIRING_MISMATCH)"\s*\}/g)) {
        codeOnly.push(`${r}: ${m[1]}`);
      }
    }
    // nftCoreClient prints `data.message ?? data.reasons ?? data.error`, so a
    // code with no message reaches the screen as "RPC_NOT_CONFIGURED".
    check("no config-shaped refusal is code-only (the client would print the code)", codeOnly.length === 0, codeOnly.join("\n      "));
  }

  // ── executed: stubs for the routes' I/O ──
  const stub = (rel: string, exports: Record<string, unknown>) => {
    const p = require.resolve(join(ROOT, "src", rel));
    require.cache[p] = { id: p, filename: p, loaded: true, exports } as unknown as NodeJS.Module;
  };
  const so = require.resolve("server-only");
  require.cache[so] = { id: so, filename: so, loaded: true, exports: {} } as unknown as NodeJS.Module;
  const db: Record<string, Record<string, (...a: unknown[]) => unknown>> = {};
  stub("lib/prisma", { prisma: new Proxy({}, { get: (_t, k: string) => db[k] ?? {} }) });
  stub("lib/auth", {
    getCurrentUser: async () => ({ id: "gate-viewer" }),
    requireUser: async () => ({ id: "gate-viewer" }),
  });
  stub("lib/demoModeServer", { getDemoMode: async () => false });

  // Capture the server log: the internal detail must land THERE.
  const logged: string[] = [];
  const quiet = <T,>(fn: () => Promise<T>) => async () => {
    const w = console.warn;
    const e = console.error;
    console.warn = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
    console.error = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
    try {
      return await fn();
    } finally {
      console.warn = w;
      console.error = e;
    }
  };

  // The EVM readiness variables, set for one call and put back.
  const GATE_EVM_TREASURY = "0x00000000000000000000000000000000000000A1";
  const EVM_KEYS = ["NEXT_PUBLIC_PLATFORM_TREASURY_EVM", "NEXT_PUBLIC_APP_URL", "VERCEL_URL", "VERCEL_BRANCH_URL"] as const;
  const withEvmEnv = async <T,>(env: Partial<Record<(typeof EVM_KEYS)[number], string>>, fn: () => Promise<T>): Promise<T> => {
    const saved = EVM_KEYS.map((k) => [k, process.env[k]] as const);
    for (const k of EVM_KEYS) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
    try {
      return await fn();
    } finally {
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };

  const savedRpc = process.env.SOLANA_RPC_URL;
  try {
    // ── the adapter ──
    const A = await import("../src/lib/mint/adapter");
    const reasons: string[] = [];
    const collect = async () => {
      for (const row of A.adapterReadiness()) if (row.reason) reasons.push(row.reason);
      for (const c of ["ETHEREUM", "ROBINHOOD", "SOLANA"] as const) {
        const a = A.adapterFor(c);
        const caps = a.capabilities();
        for (const r of [a.readiness(), caps.read, caps.deploy, caps.mint]) if (!r.ready) reasons.push(r.reason);
        const d = await a.deployCollection({ name: "x", symbol: "X", supply: 1, metadataUri: "https://x", authority: "x" });
        const m = await a.mint({ to: "x", quantity: 1, contractAddress: "x" });
        if (!d.ok) reasons.push(d.reason);
        if (!m.ok) reasons.push(m.reason);
      }
    };
    delete process.env.SOLANA_RPC_URL;
    await quiet(collect)();
    process.env.SOLANA_RPC_URL = "http://127.0.0.1:8899";
    await quiet(collect)();
    // 2026-11-15: the EVM deploy has a THIRD refusal — no usable public app
    // origin to write into a collection's metadata root. It only shows once
    // the treasury is set, so collect it under that configuration too.
    await withEvmEnv({ NEXT_PUBLIC_PLATFORM_TREASURY_EVM: GATE_EVM_TREASURY, NEXT_PUBLIC_APP_URL: "http://localhost:3000" }, quiet(collect));
    checkCopy("every mint adapter reason (readiness, capabilities, deploy / mint refusals; RPC set and unset) passes the denylist", reasons);
    const rows = A.adapterReadiness();
    check(
      "GET /api/mint/chains' rows keep their shape: { chain, ready, reason?, capabilities: { read, deploy, mint } }",
      rows.length === 3 &&
        rows.every(
          (r) =>
            Object.keys(r).filter((k) => k !== "reason").sort().join(",") === "capabilities,chain,ready" &&
            Object.keys(r.capabilities).sort().join(",") === "deploy,mint,read"
        ),
      JSON.stringify(rows)
    );

    // ── POST /api/collections ──
    const create = await import("../src/app/api/collections/route");
    const body = (chain?: string) =>
      new Request("http://gate/api/collections", {
        method: "POST",
        body: JSON.stringify({
          name: "Gate Copy",
          symbol: "GATE",
          bannerUrl: "https://example.com/b.png",
          avatarUrl: "https://example.com/a.png",
          currency: "SOL",
          mintPrice: 0,
          supply: 10,
          compressed: false,
          ...(chain ? { chain } : {}),
        }),
      });
    let createCalls = 0;
    let createFails = false;
    db.collection = {
      create: async () => {
        createCalls++;
        if (createFails) throw new Error('Invalid `prisma.collection.create()` invocation: relation "Collection" does not exist');
        return { id: "gate-col", slug: "gate-copy" };
      },
    };

    logged.length = 0;
    // The treasury is cleared for this call so the check does not depend on
    // what the shell happens to export.
    const evm = await withEvmEnv({}, quiet(async () => create.POST(body("ETHEREUM"))));
    const evmBody = (await evm.json()) as { error?: string; message?: string };
    check(
      "POST, Ethereum: still 409 CHAIN_NOT_READY (the code the client branches on), nothing written",
      evm.status === 409 && evmBody.error === "CHAIN_NOT_READY" && createCalls === 0,
      JSON.stringify(evmBody)
    );
    checkCopy("…its message is viewer copy", [evmBody.message ?? ""]);
    check(
      // ⚠️ CHANGED DELIBERATELY 2026-11-15 (the EVM NFT mint rebased onto this
      // gate). This pinned the operator script (`npm run deploy:evm:nft`) and
      // SigmaNFTCollection.sol. The creator now deploys SigmaBasicNFT from
      // their own wallet, and what a deployment is missing when it refuses is
      // Sigma's EVM treasury — so THAT is the detail the log must carry.
      "…and the deploy detail (the missing treasury variable, the contract path) went to the server log",
      logged.some((l) => l.includes("NEXT_PUBLIC_PLATFORM_TREASURY_EVM") && l.includes("contracts/evm/SigmaBasicNFT.sol")),
      logged.join(" | ") || "nothing logged"
    );

    // 2026-11-15: the treasury is set but the app origin is the development
    // default. The metadata root is fixed in the contract and is never taken
    // from the request, so this deployment does not offer the deploy.
    for (const chain of ["ROBINHOOD", "ETHEREUM"] as const) {
      logged.length = 0;
      const before = createCalls;
      const res = await withEvmEnv(
        { NEXT_PUBLIC_PLATFORM_TREASURY_EVM: GATE_EVM_TREASURY, NEXT_PUBLIC_APP_URL: "http://localhost:3000" },
        quiet(async () => create.POST(body(chain)))
      );
      const b = (await res.json()) as { error?: string; message?: string };
      check(
        `POST, ${chain} with no usable app origin: 409 CHAIN_NOT_READY, nothing written`,
        res.status === 409 && b.error === "CHAIN_NOT_READY" && createCalls === before,
        JSON.stringify(b)
      );
      checkCopy("…its message is viewer copy", [b.message ?? ""]);
      check(
        "…the variable is named in the server log only, and the request's own host is in neither",
        logged.some((l) => l.includes("NEXT_PUBLIC_APP_URL")) &&
          !JSON.stringify(b).includes("NEXT_PUBLIC_APP_URL") &&
          !/\bgate\b|localhost/.test(JSON.stringify(b)),
        logged.join(" | ") || "nothing logged"
      );
    }
    // 2026-11-15: an EVM collection with no USD price is refused, not priced
    // at zero (the gate's body sends none). Checked before any wallet lookup.
    {
      logged.length = 0;
      const before = createCalls;
      const res = await withEvmEnv(
        { NEXT_PUBLIC_PLATFORM_TREASURY_EVM: GATE_EVM_TREASURY, NEXT_PUBLIC_APP_URL: "https://app.sigma-gate.example" },
        quiet(async () => create.POST(body("ROBINHOOD")))
      );
      const b = (await res.json()) as { error?: string; message?: string };
      check(
        "POST, Robinhood with no USD price: 400 PRICE_REQUIRED, nothing written",
        res.status === 400 && b.error === "PRICE_REQUIRED" && createCalls === before,
        JSON.stringify(b)
      );
      checkCopy("…its message is viewer copy", [b.message ?? ""]);
    }

    // ── /api/collections/[id]/evm/deploy-args ──
    {
      const deployArgs = await import("../src/app/api/collections/[id]/evm/deploy-args/route");
      const call = () =>
        deployArgs.POST(new Request("http://gate/deploy-args", { method: "POST", body: "{}" }), { params: Promise.resolve({ id: "gate-col" }) });
      const row = { id: "gate-col", name: "Gate Copy", symbol: "GATE", supply: 10, royaltyBps: 0, mintPriceMicroUsd: 0n, chain: "ROBINHOOD", createdById: "gate-viewer", deployStatus: "NOT_DEPLOYED", contractAddress: null };
      const answers: { error?: string; message?: string }[] = [];
      // The create stub is put back afterwards: the POST checks below need it.
      const createStub = db.collection;
      const ask = async (r: Record<string, unknown> | null, env: Parameters<typeof withEvmEnv>[0] = {}) => {
        db.collection = { findUnique: async () => r };
        const res = await withEvmEnv(env, quiet(call));
        const b = (await res.json()) as { error?: string; message?: string };
        answers.push(b);
        return { status: res.status, ...b };
      };
      const notFound = await ask(null);
      const forbidden = await ask({ ...row, createdById: "someone-else" });
      const deployed = await ask({ ...row, deployStatus: "DEPLOYED", contractAddress: "0x00000000000000000000000000000000000000b2" });
      logged.length = 0;
      const noTreasury = await ask(row);
      const treasuryLogged = logged.some((l) => l.includes("NEXT_PUBLIC_PLATFORM_TREASURY_EVM"));
      logged.length = 0;
      const noOrigin = await ask(row, { NEXT_PUBLIC_PLATFORM_TREASURY_EVM: GATE_EVM_TREASURY, NEXT_PUBLIC_APP_URL: "http://localhost:3000" });
      const originLogged = logged.some((l) => l.includes("NEXT_PUBLIC_APP_URL"));
      check(
        "deploy-args: NOT_FOUND / FORBIDDEN / ALREADY_DEPLOYED / CHAIN_NOT_READY keep their codes and statuses",
        notFound.status === 404 && notFound.error === "NOT_FOUND" &&
          forbidden.status === 403 && forbidden.error === "FORBIDDEN" &&
          deployed.status === 409 && deployed.error === "ALREADY_DEPLOYED" &&
          noTreasury.status === 409 && noTreasury.error === "CHAIN_NOT_READY" &&
          noOrigin.status === 409 && noOrigin.error === "CHAIN_NOT_READY",
        JSON.stringify([notFound, forbidden, deployed, noTreasury, noOrigin])
      );
      check("…none of them is code-only (the client would fall back to generic copy)", answers.every((a) => !!a.message?.trim()), JSON.stringify(answers));
      checkCopy("…and every message is viewer copy", answers.map((a) => a.message ?? ""));
      check(
        "…a readiness refusal names what is missing in the server log (the treasury; then the app origin)",
        treasuryLogged && originLogged,
        `treasury logged: ${treasuryLogged}; origin logged: ${originLogged}`
      );
      db.collection = createStub;
    }

    delete process.env.SOLANA_RPC_URL;
    logged.length = 0;
    const sol = await quiet(async () => create.POST(body("SOLANA")))();
    const solBody = (await sol.json()) as { ok?: boolean; onchain?: { status?: string; reason?: string } };
    check(
      "POST, Solana with no RPC: still saves DB-only (onchain OFF), with a reason",
      sol.status === 200 && solBody.ok === true && solBody.onchain?.status === "OFF" && !!solBody.onchain?.reason,
      JSON.stringify(solBody)
    );
    checkCopy("…`onchain.reason` is viewer copy", [solBody.onchain?.reason ?? ""]);
    check("…and SOLANA_RPC_URL is named in the server log only", logged.some((l) => l.includes("SOLANA_RPC_URL")), logged.join(" | "));

    createFails = true;
    logged.length = 0;
    const dbErr = await quiet(async () => create.POST(body()))();
    const dbBody = JSON.stringify(await dbErr.json());
    check(
      "POST, database failure: 503 DB_NOT_READY with viewer copy, no raw exception text",
      dbErr.status === 503 && JSON.parse(dbBody).error === "DB_NOT_READY" && !/prisma|relation|Collection"/i.test(dbBody),
      dbBody
    );
    checkCopy("…its message is viewer copy", [JSON.parse(dbBody).message ?? ""]);
    check("…and the raw text is in the server log", logged.some((l) => l.includes('relation "Collection" does not exist')), logged.join(" | "));

    // ── /api/collections/[id]/render ──
    const render = await import("../src/app/api/collections/[id]/render/route");
    const ctx = () => ({ params: Promise.resolve({ id: "gate-col" }) });
    const RAW_ENQUEUE = 'Invalid `prisma.renderJob.create()` invocation: relation "RenderJob" does not exist';
    let jobRow: Record<string, unknown> | null = null;
    db.collection = {
      findUnique: async () => ({ id: "gate-col", createdById: "gate-viewer", supply: 10, imagesRendered: false }),
    };
    db.generatedItem = { count: async () => 10 };
    db.renderJob = {
      findFirst: async () => jobRow,
      create: async () => {
        throw new Error(RAW_ENQUEUE);
      },
    };
    logged.length = 0;
    const enq = await quiet(async () =>
      render.POST(new Request("http://gate/render", { method: "POST", body: "{}" }), ctx())
    )();
    const enqBody = JSON.stringify(await enq.json());
    check(
      "render POST, enqueue failure: 500 ENQUEUE_FAILED, no raw exception text",
      enq.status === 500 && JSON.parse(enqBody).error === "ENQUEUE_FAILED" && !enqBody.includes("prisma") && !enqBody.includes("RenderJob"),
      enqBody
    );
    checkCopy("…its message is viewer copy", [JSON.parse(enqBody).message ?? ""]);
    check("…and the raw text is in the server log", logged.some((l) => l.includes(RAW_ENQUEUE)), logged.join(" | "));

    const V = await import("../src/lib/mint/viewerCopy");
    const job = (lastError: string | null) => ({
      id: "gate-job",
      status: "FAILED",
      totalPieces: 10,
      renderedPieces: 3,
      pageSize: 50,
      lastError,
      attempts: 3,
      startedAt: null,
      finishedAt: null,
    });
    const getErr = async (lastError: string | null) => {
      jobRow = job(lastError);
      const res = await render.GET(new Request("http://gate/render"), ctx());
      return ((await res.json()) as { job: { lastError: string | null } }).job.lastError;
    };
    const RAW_RENDER = "fetch failed: ENOENT /var/task/.next/server/chunks/sharp-linux-x64.node";
    check(
      "render GET: a raw worker exception on the job is served as RENDER_FAILED_COPY",
      (await getErr(RAW_RENDER)) === V.RENDER_FAILED_COPY,
      `got ${JSON.stringify(await getErr(RAW_RENDER))}`
    );
    check(
      "…the worker's own creator copy passes through, and no error stays null",
      (await getErr("This collection has no trait layers to render from.")) === "This collection has no trait layers to render from." &&
        (await getErr(null)) === null
    );
    checkCopy("…RENDER_FAILED_COPY and the pass-through set are viewer copy", [
      V.RENDER_FAILED_COPY,
      "Collection no longer exists.",
      "This collection has no trait layers to render from.",
    ]);
  } finally {
    if (savedRpc === undefined) delete process.env.SOLANA_RPC_URL;
    else process.env.SOLANA_RPC_URL = savedRpc;
  }
}

// ─────────────────────────────────────────────────────────────────────────
const CLIENT_FILES = [
  "src/components/create/CreateConsole.tsx",
  "src/components/collections/CreateCollectionModal.tsx",
  "src/components/collections/CollectionChainPanel.tsx",
  "src/components/collections/PublicMintButton.tsx",
  "src/components/collections/MintedItemGrid.tsx",
  "src/components/collections/CollectionItemGrid.tsx",
  "src/components/collections/CollectionRenderPanel.tsx",
  // 2026-11-15: the EVM NFT mint's three client files. They were added with
  // the PR and left off this list, so the gate stayed green while they
  // printed a route's bare code ("UNAUTHORIZED"), the wallet's raw message
  // and viem's multi-line request error (endpoint URL included).
  "src/lib/evm/nft/useEvmNftCollection.ts",
  "src/components/collections/EvmCollectionChainPanel.tsx",
  "src/components/collections/EvmPublicMintButton.tsx",
];

async function sectionI() {
  section("§I  Collection error display on the client: no codes, no raw messages");
  {
    // A setError / setQuoteErr / setReadErr argument may not read a thrown
    // error's message or a response's code directly; it goes through
    // viewerError.ts.
    const RAW = /\be\.message\b|\berr\.message\b|\.error\b|\bString\(\s*e\s*\)/;
    const hits: string[] = [];
    for (const f of CLIENT_FILES) {
      const src = read(f);
      // CreateConsole's token-launch path (PipelineError) is a separate surface.
      const scoped = f.endsWith("CreateConsole.tsx")
        ? src.slice(src.indexOf('fetch("/api/collections"'), src.indexOf('fetch("/api/collections"') + 4000)
        : src;
      for (const m of scoped.matchAll(/\bset(?:Error|QuoteErr|ReadErr)\(/g)) {
        const args = callArgs(scoped, m.index! + m[0].length - 1);
        if (RAW.test(args)) hits.push(`${f}: ${args.replace(/\s+/g, " ").slice(0, 140)}`);
      }
      for (const m of scoped.matchAll(/\bthrow new (?:Error|ViewerError|EvmNftError)\(/g)) {
        const args = callArgs(scoped, m.index! + m[0].length - 1);
        if (/\.error\b|\.message\b/.test(args) && !/^\s*responseErrorCopy\(/.test(args)) hits.push(`${f}: throw ${args.slice(0, 140)}`);
      }
    }
    check(
      "no collection error display prints a raw thrown message or a response's `error` code",
      hits.length === 0,
      hits.join("\n      ")
    );
    const missingImport = CLIENT_FILES.filter((f) => !/from "@\/lib\/mint\/viewerError";/.test(read(f)));
    check("…every one of them takes its error copy from viewerError.ts", missingImport.length === 0, missingImport.join(", "));
  }
  {
    const client = read("src/lib/solana/nftCoreClient.ts");
    check(
      "nftCoreClient: NftPathError extends ViewerError (its message is viewer copy by construction)",
      /export class NftPathError extends ViewerError\b/.test(client)
    );
    const msgs: string[] = [];
    const dynamic: string[] = [];
    for (const m of client.matchAll(/\bnew NftPathError\(/g)) {
      const args = callArgs(client, m.index! + m[0].length - 1);
      const lits = stringLiterals(args);
      if (/^\s*[^,]+,\s*why\s*$/.test(args)) continue; // postRecorded: responseErrorCopy, pinned below
      if (lits.length < 2 || /\$\{|`/.test(args.slice(args.indexOf(",")))) dynamic.push(args.replace(/\s+/g, " ").slice(0, 120));
      else msgs.push(lits[1]);
    }
    check("every NftPathError message is a fixed literal (no interpolated exception text)", dynamic.length === 0, dynamic.join("\n      "));
    checkCopy("…and every one passes the denylist", msgs);
    check(
      "postRecorded builds its message with responseErrorCopy (never the code, `reasons` or the HTTP status)",
      /const why = responseErrorCopy\(data, "[^"]+"\);/.test(client) && !/data\??\.reasons/.test(client)
    );
  }
  {
    // The EVM twin of the NftPathError block above (2026-11-15).
    const hook = read("src/lib/evm/nft/useEvmNftCollection.ts");
    check(
      "useEvmNftCollection: EvmNftError extends ViewerError (its message is viewer copy by construction)",
      /export class EvmNftError extends ViewerError\b/.test(hook)
    );
    const msgs: string[] = [];
    const dynamic: string[] = [];
    for (const m of hook.matchAll(/\bnew EvmNftError\(/g)) {
      const args = callArgs(hook, m.index! + m[0].length - 1);
      if (/^\s*code,\s*why\s*$/.test(args)) continue; // postRecorded: responseErrorCopy, pinned below
      const lits = stringLiterals(args);
      if (lits.length < 2 || /\$\{|`|\?|\+/.test(args.slice(args.indexOf(",")))) dynamic.push(args.replace(/\s+/g, " ").slice(0, 120));
      else msgs.push(lits[1]);
    }
    check(
      "every EvmNftError message is one fixed literal (no hash, address, chain id or exception text interpolated)",
      msgs.length >= 10 && dynamic.length === 0,
      dynamic.join("\n      ") || `only ${msgs.length} found`
    );
    checkCopy("…and every one passes the denylist", msgs);
    check(
      "its postRecorded builds the message with responseErrorCopy and keeps the route's code only as `code`",
      /const why = responseErrorCopy\(data, "[^"]+"\);/.test(hook) &&
        /const code = typeof data\?\.error === "string" \? data\.error : "SERVER";/.test(hook) &&
        /lastErr = new EvmNftError\(code, why\);/.test(hook) &&
        !/data\??\.reasons|`HTTP \$\{/.test(hook)
    );
    const shown: string[] = [];
    for (const f of ["src/components/collections/EvmCollectionChainPanel.tsx", "src/components/collections/EvmPublicMintButton.tsx"]) {
      const src = read(f);
      const calls = [...src.matchAll(/\bset(?:Error|ReadErr)\(/g)].map((m) => callArgs(src, m.index! + m[0].length - 1).trim());
      const bad = calls.filter((a) => a !== "null" && !/^thrownErrorCopy\(e, "[^"]+"\)$/.test(a));
      check(`${f}: every error it shows is thrownErrorCopy(e, <fixed fallback>)`, calls.length >= 2 && bad.length === 0, bad.join(" | "));
      for (const a of calls) shown.push(...stringLiterals(a));
      check(`…and it never reads \`.message\` off a thrown error`, !/\be\.message\b|instanceof Error \? e/.test(src));
    }
    checkCopy("…the fallbacks pass the denylist", shown);
  }
  {
    const V = await import("../src/lib/mint/viewerError");
    const err = console.error;
    console.error = () => undefined;
    try {
      const shown = [
        V.responseErrorCopy({ error: "RPC_NOT_CONFIGURED" }, "Fallback copy for the gate."),
        V.responseErrorCopy({ error: "SOLD_OUT" }, "x"),
        V.responseErrorCopy(null, "Fallback copy for the gate."),
        V.thrownErrorCopy(new Error("Send failed: failed to send transaction: Blockhash not found"), "Fallback copy for the gate."),
        V.thrownErrorCopy("raw", "Fallback copy for the gate."),
      ];
      check(
        "executed: a code-only body never shows the code, and a raw Error never shows its text",
        !shown.some((x) => /RPC_NOT_CONFIGURED|Blockhash|Send failed|raw/.test(x)) &&
          shown[0] === "Fallback copy for the gate." &&
          shown[3] === "Fallback copy for the gate.",
        JSON.stringify(shown)
      );
      checkCopy("…and every copy viewerError.ts can produce passes the denylist", [
        ...shown,
        V.TRY_AGAIN_COPY,
        ...["UNAUTHORIZED", "FORBIDDEN", "NOT_YOURS", "NOT_FOUND", "RATE_LIMITED", "INVALID_BODY"].map((c) =>
          V.responseErrorCopy({ error: c }, "Fallback copy for the gate.")
        ),
      ]);
      check(
        "…a ViewerError's own message IS shown, and a route `message` wins over the code",
        V.thrownErrorCopy(new V.ViewerError("Your wallet didn't sign, so nothing was sent."), "f") ===
          "Your wallet didn't sign, so nothing was sent." &&
          V.responseErrorCopy({ error: "X_Y", message: "Every item in this drop is minted." }, "f") === "Every item in this drop is minted."
      );
    } finally {
      console.error = err;
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────
// §J runs BEFORE §G, and cleans up after itself: it loads the REAL items
// loader against an in-memory prisma, then drops every module it put in the
// require cache, so §G's stubs resolve exactly as they did without it.
//
// WHY (founder 2026-11-12): "Sigma Mint Path Test's card opens another
// collection's grid". A collection minted through the mpl-core path has Mint
// rows and no GeneratedItem rows; getMarketItems read only GeneratedItem, so
// it answered `source: "empty"` and the page filled the grid with the demo
// fixture (Demo on) or "No items yet" (Demo off) under a header that named a
// collection with a real minted piece. The loader now serves those Mint rows.
// The in-memory prisma §J and §K both load the REAL loaders against. Only the
// operators those loaders use are understood; anything else throws, so a
// loader change that leans on an unmodelled operator fails loudly instead of
// silently matching every row.
type MemRow = Record<string, unknown>;
type MemCall = { model: string; op: string; where: MemRow; orderBy: unknown };
function memoryPrisma<K extends string>(T: Record<K, MemRow[]>) {
  type OrderSpec = "asc" | "desc" | { sort: "asc" | "desc"; nulls?: "first" | "last" };
  const calls: MemCall[] = [];
  const matches = (r: MemRow, where: MemRow = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === "OR") return (v as MemRow[]).some((w) => matches(r, w));
      if (v === null) return r[k] == null;
      if (typeof v === "object" && !(v instanceof Date)) {
        const c = v as { in?: unknown[]; notIn?: unknown[]; not?: unknown; equals?: unknown; mode?: string; lt?: number; gte?: number };
        // The reveal rule's index range (src/lib/marketplace/reveal.ts).
        if ("lt" in c) return r[k] != null && (r[k] as number) < (c.lt as number);
        if ("gte" in c) return r[k] != null && (r[k] as number) >= (c.gte as number);
        if ("in" in c) return (c.in ?? []).includes(r[k]);
        if ("notIn" in c) return !(c.notIn ?? []).includes(r[k]);
        if ("not" in c) return c.not === null ? r[k] != null : r[k] !== c.not;
        if ("equals" in c) {
          return c.mode === "insensitive"
            ? String(r[k]).toLowerCase() === String(c.equals).toLowerCase()
            : r[k] === c.equals;
        }
        throw new Error(`stub prisma: unsupported where on ${k}: ${JSON.stringify(v)}`);
      }
      return r[k] === v;
    });
  const cmp = (x: unknown, y: unknown) => {
    const n = (v: unknown) => (v instanceof Date ? v.getTime() : typeof v === "bigint" ? Number(v) : v) as number | string;
    return n(x) < n(y) ? -1 : n(x) > n(y) ? 1 : 0;
  };
  // Postgres semantics: NULLS LAST ascending, NULLS FIRST descending, unless
  // the spec says otherwise.
  const ordered = (rows: MemRow[], orderBy: unknown) => {
    const keys = ([orderBy].flat().filter(Boolean) as Record<string, OrderSpec>[]).map((o) => {
      const [k, spec] = Object.entries(o)[0];
      const dir = typeof spec === "string" ? spec : spec.sort;
      const nulls = (typeof spec === "object" && spec.nulls) || (dir === "asc" ? "last" : "first");
      return { k, dir, nulls };
    });
    return [...rows].sort((a, b) => {
      for (const { k, dir, nulls } of keys) {
        const x = a[k];
        const y = b[k];
        if (x == null && y == null) continue;
        if (x == null || y == null) return (x == null) === (nulls === "first") ? -1 : 1;
        const c = cmp(x, y) * (dir === "desc" ? -1 : 1);
        if (c !== 0) return c;
      }
      return 0;
    });
  };
  const model = (name: K) => {
    const pick = (op: string, a: { where?: MemRow; orderBy?: unknown } = {}) => {
      calls.push({ model: name, op, where: a.where ?? {}, orderBy: a.orderBy });
      return ordered(T[name].filter((r) => matches(r, a.where)), a.orderBy);
    };
    return {
      findMany: async (a: { where?: MemRow; orderBy?: unknown; skip?: number; take?: number } = {}) => {
        const rows = pick("findMany", a);
        const skip = a.skip ?? 0;
        return rows.slice(skip, a.take == null ? undefined : skip + a.take);
      },
      count: async (a: { where?: MemRow } = {}) => pick("count", a).length,
      findFirst: async (a: { where?: MemRow; orderBy?: unknown } = {}) => pick("findFirst", a)[0] ?? null,
      findUnique: async (a: { where?: MemRow } = {}) => {
        // The only compound key items.ts reads: GeneratedItem (collectionId, index).
        const w = (a.where ?? {}) as { collectionId_index?: MemRow };
        return pick("findUnique", { where: w.collectionId_index ?? w })[0] ?? null;
      },
      // holdings.ts' per-collection position count: by one key, _count._all.
      groupBy: async (a: { by: string[]; where?: MemRow }) => {
        if (a.by.length !== 1) throw new Error(`stub prisma: groupBy on ${a.by.join(",")}`);
        const key = a.by[0];
        const counts = new Map<unknown, number>();
        for (const r of pick("groupBy", a)) counts.set(r[key], (counts.get(r[key]) ?? 0) + 1);
        return [...counts].map(([v, n]) => ({ [key]: v, _count: { _all: n } }));
      },
    };
  };
  const prisma = Object.fromEntries((Object.keys(T) as K[]).map((k) => [k, model(k)])) as Record<
    K,
    ReturnType<typeof model>
  > & { $queryRaw: () => Promise<unknown[]> };
  // traitCounts' aggregate. No trait data is needed for these scenarios.
  prisma.$queryRaw = async () => [];
  return { prisma, calls };
}
function stubModule(rel: string, exports: Record<string, unknown>) {
  const p = require.resolve(join(ROOT, "src", rel));
  require.cache[p] = { id: p, filename: p, loaded: true, exports } as unknown as NodeJS.Module;
}
function stubServerOnly() {
  const so = require.resolve("server-only");
  require.cache[so] = { id: so, filename: so, loaded: true, exports: {} } as unknown as NodeJS.Module;
}

async function sectionJ() {
  section("§J  The items loader, executed: a minted-only collection's grid is its own Mint rows");
  const before = new Set(Object.keys(require.cache));
  try {
    type Row = MemRow;
    const T: Record<"collection" | "generatedItem" | "mint", Row[]> = { collection: [], generatedItem: [], mint: [] };
    const { prisma, calls } = memoryPrisma(T);
    const stub = stubModule;
    stubServerOnly();
    stub("lib/prisma", { prisma });
    const OWNER = "GateOwnerWa11et1111111111111111111111111111";
    stub("lib/marketplace/identity", {
      identitiesForWallets: async (ws: (string | null | undefined)[]) =>
        new Map(ws.filter((w): w is string => w === OWNER).map((w) => [w, { handle: "gate", wallet: w }])),
    });
    const items = await import("../src/lib/marketplace/items");

    const at = (min: number) => new Date(Date.UTC(2026, 10, 10, 0, min));
    // A — the founder's case: no GeneratedItem rows, N confirmed Mint rows
    // (recorded out of index order), and one PENDING row that must not show.
    const A = {
      id: "gate-col-minted",
      slug: "gate-minted",
      name: "Gate Minted Path",
      supply: 5,
      avatarUrl: "https://gate.example/avatar.png",
      // Three confirmed + one PENDING reservation (the counter counts it).
      minted: 4,
      createdById: "gate-creator",
    };
    // B — a generated collection that ALSO has a (Solana) mint: its grid must
    // still be the GeneratedItem path, untouched.
    // Its counter is 1 (the one mint, at index 0): the public sees only that
    // piece (audit F073); its creator sees the whole pool.
    const B = { id: "gate-col-generated", slug: "gate-generated", name: "Gate Generated", supply: 4, minted: 1, createdById: "gate-creator" };
    // C — nothing at all: still the genuinely-empty answer.
    const C = { id: "gate-col-empty", slug: "gate-empty", name: "Gate Empty", supply: 10, minted: 0, createdById: "gate-creator" };
    // D — an EVM collection with no generated pool, MORE than the loader's
    // 2000-row window of recorded mints, and one legacy row written before
    // Mint.itemIndex existed (placed by its tokenId, past the window).
    const D = { id: "gate-col-evm", slug: "gate-evm", name: "Gate Evm", supply: 3000, avatarUrl: null, minted: 2002, createdById: "gate-creator" };
    T.collection.push(A, B, C, D);
    const mint = (collectionId: string, itemIndex: number | null, status: string, n: number) => ({
      id: `${collectionId}-mint-${n}`,
      collectionId,
      chain: "SOLANA",
      status,
      itemIndex,
      mintAddress: `GateAsset${n}`,
      tokenId: null,
      ownerWallet: OWNER,
      mintedAt: at(n),
      priceMicroUsdAtMint: BigInt(2_500_000),
    });
    T.mint.push(
      mint(A.id, 2, "CONFIRMED", 1),
      mint(A.id, 0, "CONFIRMED", 2),
      mint(A.id, 1, "CONFIRMED", 3),
      mint(A.id, 3, "PENDING", 4),
      mint(B.id, 0, "CONFIRMED", 5)
    );
    for (let k = 0; k <= 2000; k++) {
      T.mint.push({ ...mint(D.id, k, "CONFIRMED", 100 + k), chain: "ROBINHOOD", mintAddress: null, tokenId: String(k + 1) });
    }
    T.mint.push({ ...mint(D.id, null, "CONFIRMED", 9000), chain: "ROBINHOOD", mintAddress: null, tokenId: "2501" });
    const genRanks = [3, 1, 4, 2];
    genRanks.forEach((rank, index) =>
      T.generatedItem.push({
        id: `gate-gen-${index}`,
        collectionId: B.id,
        index,
        traits: {},
        rarityScore: 10 - rank,
        rarityRank: rank,
        imageUrl: null,
        createdAt: at(index),
      })
    );
    const N = 3;

    for (const demo of [false, true]) {
      const page = await items.getMarketItems(A.slug, { demo });
      const names = page?.items.map((i) => i.name) ?? [];
      check(
        `Demo ${demo ? "on" : "off"}: a collection with 0 GeneratedItem and ${N} confirmed Mint rows → ${N} items, source "db", named "${A.name} #…"`,
        page != null &&
          page.items.length === N &&
          page.total === N &&
          page.source === "db" &&
          JSON.stringify(names) === JSON.stringify([1, 2, 3].map((k) => `${A.name} #${k}`)) &&
          page.items.every((i, k) => i.index === k && i.num === k + 1 && i.id === `${A.id}:${k}` && i.minted === true),
        JSON.stringify(page && { total: page.total, source: page.source, items: page.items.map((i) => [i.id, i.name, i.minted]) })
      );
    }
    {
      const page = await items.getMarketItems(A.slug, { demo: false });
      const it0 = page?.items[0];
      check(
        "…each item is ITS OWN Mint row: asset, chain, owner, mint time and price — and Demo off lists nothing",
        it0?.assetId === "GateAsset2" &&
          it0.chain === "Solana" &&
          it0.owner?.handle === "gate" &&
          it0.mintedIso === at(2).toISOString() &&
          it0.mintPriceUsd === 2.5 &&
          (page?.items ?? []).every((i) => !i.listed && i.priceUsd == null),
        JSON.stringify(it0)
      );
      const one = await items.getMarketItem(A.slug, 1, false);
      check(
        "…and the single-item read opens the same piece",
        one?.name === `${A.name} #2` && one.assetId === "GateAsset3",
        JSON.stringify(one)
      );
      check(
        "…drawn with the image the asset itself carries (the collection avatar, as its metadata says), never a placeholder the real piece lacks",
        (page?.items ?? []).every((i) => i.imageUrl === A.avatarUrl) && one?.imageUrl === A.avatarUrl,
        JSON.stringify(page?.items.map((i) => i.imageUrl))
      );
      check(
        "…and its page says it has no rarity (the \"rarity\" gap the client disables the rank sorts by)",
        (page?.gaps ?? []).some((g) => g.field === "rarity"),
        JSON.stringify(page?.gaps.map((g) => g.field))
      );
      let refused = 0;
      for (const sort of ["rank-asc", "rank-desc"] as const) {
        try {
          await items.getMarketItems(A.slug, { demo: false, sort, refuseUnservableSort: true });
        } catch (e) {
          if (e instanceof items.ItemsSortRefusedError && e.sort === sort) refused++;
        }
      }
      const internal = await items.getMarketItems(A.slug, { demo: false, sort: "rank-asc" });
      check(
        "…a rarity sort the viewer chose is REFUSED (ItemsSortRefusedError → the route's SORT_UNAVAILABLE), never served as mint order; internal callers keep index order",
        refused === 2 && JSON.stringify(internal?.items.map((i) => i.index)) === "[0,1,2]",
        `refused ${refused}; internal ${JSON.stringify(internal?.items.map((i) => i.index))}`
      );
    }
    {
      const legacy = await items.getMarketItem(D.slug, 2500, false);
      const recorded = await items.getMarketItem(D.slug, 2000, false);
      const missing = await items.getMarketItem(D.slug, 2999, false);
      check(
        "The single-item read finds a legacy EVM piece the grid placed by its tokenId, past the 2000-row window — and nothing at an index no piece holds",
        legacy?.index === 2500 &&
          legacy.assetId === "2501" &&
          legacy.name === `${D.name} #2501` &&
          recorded?.index === 2000 &&
          recorded.assetId === "2001" &&
          missing === null,
        JSON.stringify({ legacy: legacy && [legacy.index, legacy.assetId], recorded: recorded && [recorded.index, recorded.assetId], missing })
      );
    }
    {
      calls.length = 0;
      const page = await items.getMarketItems(B.slug, { demo: false, viewerId: "gate-creator" });
      const byRank = [...genRanks.keys()].sort((x, y) => genRanks[x] - genRanks[y]);
      const mintReads = calls.filter((c) => c.model === "mint");
      check(
        "With GeneratedItem rows the GeneratedItem path is unchanged: source \"derived\", ids and order off GeneratedItem by rank, the Solana mint not joined",
        page != null &&
          page.source === "derived" &&
          page.total === genRanks.length &&
          JSON.stringify(page.items.map((i) => i.id)) === JSON.stringify(byRank.map((i) => `gate-gen-${i}`)) &&
          page.items.every((i) => i.name === `${B.name} #${i.index + 1}` && i.minted === false && i.rank === genRanks[i.index]),
        JSON.stringify(page && { source: page.source, total: page.total, items: page.items.map((i) => [i.id, i.name, i.minted]) })
      );
      check(
        "…and it never consults the minted read (its only Mint query is the EVM tokenId join)",
        mintReads.length > 0 && mintReads.every((c) => "tokenId" in c.where),
        JSON.stringify(mintReads)
      );
      // Audit F073: the same grid for anyone but the creator is only the
      // revealed pieces — index 0 (below the counter of 1) — in every sort
      // and in the single-item read, so the next index's rank and art cannot
      // be read before it is minted.
      const pub = await items.getMarketItems(B.slug, { demo: false });
      const pubDesc = await items.getMarketItems(B.slug, { demo: false, sort: "rank-desc" });
      const next = await items.getMarketItem(B.slug, 1, false);
      const own = await items.getMarketItem(B.slug, 0, false);
      const creatorNext = await items.getMarketItem(B.slug, 1, false, "gate-creator");
      check(
        "Unminted pieces are withheld from the public (F073): grid and rank-desc serve index 0 only (total 1), items/<next> is null — the creator still opens it",
        pub?.total === 1 &&
          JSON.stringify(pub.items.map((i) => i.index)) === "[0]" &&
          JSON.stringify(pubDesc?.items.map((i) => i.index)) === "[0]" &&
          next === null &&
          own?.index === 0 &&
          creatorNext?.index === 1,
        JSON.stringify({ pub: pub && [pub.total, pub.items.map((i) => i.index)], desc: pubDesc?.items.map((i) => i.index), next, own: own?.index, creatorNext: creatorNext?.index })
      );
    }
    {
      const page = await items.getMarketItems(C.slug, { demo: true });
      check(
        "A collection with neither generated items nor mints still answers empty (source \"empty\", total 0)",
        page != null && page.source === "empty" && page.total === 0 && page.items.length === 0,
        JSON.stringify(page)
      );
    }
  } finally {
    for (const k of Object.keys(require.cache)) if (!before.has(k)) delete require.cache[k];
  }
}

// ─────────────────────────────────────────────────────────────────────────
// §K runs BEFORE §G and after §J, and cleans up after itself the same way: it
// loads the REAL holdings loader (getMarketHoldings → loadNftLeg → the REAL
// items loader) against an in-memory prisma, then drops every module it put
// in the require cache.
//
// WHY (founder 2026-11-12): "Fix the holdings mismatch. Pieces minted through
// the mint path have no generated item to match against, so the holdings
// endpoint drops them and max shows zero NFTs." loadNftLeg placed a held mint
// only through the EVM tokenId convention and never read Mint.itemIndex, so
// every Solana mint-path piece was unattributed: no row, and the itemOwnership
// gap. It now places by items.ts' indexForMintedPiece (recorded itemIndex on
// any chain, else the EVM tokenId rule) and, when getMarketItem finds no item
// at that index, builds the row from the mint record with buildMintedItem.
async function sectionK() {
  section("§K  The holdings loader, executed: a piece minted through the mint path is in its holder's drawer");
  const before = new Set(Object.keys(require.cache));
  try {
    const T: Record<"user" | "wallet" | "collection" | "generatedItem" | "mint" | "tokenLaunch", MemRow[]> = {
      user: [],
      wallet: [],
      collection: [],
      generatedItem: [],
      mint: [],
      tokenLaunch: [],
    };
    const { prisma } = memoryPrisma(T);
    stubServerOnly();
    stubModule("lib/prisma", { prisma });
    // The token leg reads Wallet rows (none here → a real zero, no RPC); the
    // diamond leg is off (unconfigured). Their chain clients are stubbed so a
    // stray call throws instead of reaching a network.
    const offline = () => {
      throw new Error("§K: no network in this gate");
    };
    stubModule("lib/auth", { getCurrentUser: async () => null, requireUser: offline });
    stubModule("lib/solanaConfig", { getConnection: offline });
    stubModule("lib/launchpad/solUsdOracle", { fetchSolUsd: offline });
    stubModule("lib/diamonds/onchain/config", { isDiamondsOnchain: () => false });
    stubModule("lib/diamonds/onchain/dasClient", { getAssetsByOwner: offline, collectDiamonds: offline });
    stubModule("lib/diamonds/onchain/market", { fetchOnchainMarket: offline });
    const W = {
      max: "GateMaxWa11et11111111111111111111111111111111",
      evm: "0x6a7e000000000000000000000000000000000e7a",
      orphan: "GateOrphanWa11et1111111111111111111111111111",
    };
    const handleOf = new Map<string, string>([
      [W.max, "gatemax"],
      [W.evm, "gateevm"],
      [W.orphan, "gateorphan"],
    ]);
    stubModule("lib/marketplace/identity", {
      identitiesForWallets: async (ws: (string | null | undefined)[]) =>
        new Map(
          ws
            .filter((w): w is string => !!w && handleOf.has(w))
            .map((w) => [w, { handle: handleOf.get(w), wallet: w, href: `/profile/${handleOf.get(w)}` }])
        ),
      identityForUser: async (id: string) => ({ handle: id, href: `/profile/${id}` }),
      anonymousIdentity: () => ({ handle: null }),
      profileHref: (h: string | null | undefined) => (h ? `/profile/${h}` : null),
    });
    const holdings = await import("../src/lib/marketplace/holdings");
    // Through require, NOT import(): §J already import()ed items.ts, and the
    // ESM module map keeps that instance (bound to §J's prisma) after the
    // require cache is cleaned. require answers the instance holdings.ts just
    // loaded against THIS prisma.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const items = require("../src/lib/marketplace/items") as typeof import("../src/lib/marketplace/items");
    const { nftRowsFrom } = await import("../src/lib/profile/holdingsRows");

    T.user.push(
      { id: "gatemax", username: "gatemax", greenDiamonds: BigInt(0), embeddedWalletAddress: W.max, walletAddress: null },
      { id: "gateevm", username: "gateevm", greenDiamonds: BigInt(0), embeddedWalletAddress: null, walletAddress: W.evm },
      { id: "gateorphan", username: "gateorphan", greenDiamonds: BigInt(0), embeddedWalletAddress: W.orphan, walletAddress: null }
    );
    const at = (min: number) => new Date(Date.UTC(2026, 10, 10, 0, min));
    // A — the founder's case: a Solana mint-path collection, no GeneratedItem
    // pool, one CONFIRMED mint at Mint.itemIndex 0 owned by the subject.
    // Each counter is the collection's mint count, as the mint paths keep it.
    const A = { id: "gate-hold-minted", slug: "gate-hold-mint-path", name: "Gate Mint Path Test", supply: 10, avatarUrl: "https://gate.example/hold.png", minted: 1, createdById: "gate-creator" };
    // B — an EVM collection WITH a generated pool; a legacy row (tokenId "3",
    // no itemIndex) must stay the generated item at index 2.
    const B = { id: "gate-hold-evm", slug: "gate-hold-evm", name: "Gate Hold Evm", supply: 4, avatarUrl: null, minted: 1, createdById: "gate-creator" };
    // C — a mint with neither itemIndex nor tokenId: real, unplaceable.
    const C = { id: "gate-hold-orphan", slug: "gate-hold-orphan", name: "Gate Hold Orphan", supply: 10, avatarUrl: null, minted: 1, createdById: "gate-creator" };
    // D — a PARTIAL generated pool (indexes 0–3) and a Solana mint recorded at
    // index 6: getMarketItem has no item there, so the row must be the mint
    // record itself (the fallback), not dropped.
    const D = { id: "gate-hold-partial", slug: "gate-hold-partial", name: "Gate Hold Partial", supply: 10, avatarUrl: "https://gate.example/partial.png", minted: 1, createdById: "gate-creator" };
    T.collection.push(A, B, C, D);
    const mint = (collectionId: string, chain: string, itemIndex: number | null, tokenId: string | null, owner: string, n: number) => ({
      id: `${collectionId}-mint-${n}`,
      collectionId,
      chain,
      status: "CONFIRMED",
      itemIndex,
      mintAddress: chain === "SOLANA" ? `GateHoldAsset${n}` : null,
      tokenId,
      ownerWallet: owner,
      mintedAt: at(n),
      priceMicroUsdAtMint: BigInt(1_250_000),
    });
    T.mint.push(
      mint(A.id, "SOLANA", 0, null, W.max, 1),
      mint(B.id, "ROBINHOOD", null, "3", W.evm, 2),
      mint(D.id, "SOLANA", 6, null, W.evm, 3),
      mint(C.id, "SOLANA", null, null, W.orphan, 4)
    );
    const genRanks = [3, 1, 4, 2];
    for (const col of [B, D]) {
      genRanks.forEach((rank, index) =>
        T.generatedItem.push({
          id: `${col.id}-gen-${index}`,
          collectionId: col.id,
          index,
          traits: {},
          rarityScore: 10 - rank,
          rarityRank: rank,
          imageUrl: `https://gate.example/${col.id}/${index}.png`,
          createdAt: at(index),
        })
      );
    }
    // Minute-relative fields are read off Date.now(); everything else must match.
    const shape = (it: unknown) =>
      JSON.stringify(it, (k, v) => (/AgoMin$/.test(k) ? undefined : typeof v === "bigint" ? String(v) : v));
    const fields = (h: Awaited<ReturnType<typeof holdings.getMarketHoldings>>) => (h?.gaps ?? []).map((g) => g.field);

    // (a) the founder's case
    for (const demo of [false, true]) {
      const h = await holdings.getMarketHoldings("gatemax", { demo });
      const row = h?.nfts[0];
      check(
        `(a) Demo ${demo ? "on" : "off"}: a Solana mint-path piece (Mint.itemIndex 0, no GeneratedItem pool) → exactly one NFT row, "${A.name} #1", in its own collection`,
        h != null &&
          h.nfts.length === 1 &&
          row?.collectionSlug === A.slug &&
          row.collectionId === A.id &&
          row.collectionName === A.name &&
          row.item.name === `${A.name} #1` &&
          row.item.index === 0 &&
          row.item.id === `${A.id}:0` &&
          row.valueUsd === null &&
          row.listed === row.item.listed,
        JSON.stringify(h && { nfts: h.nfts.map((n) => [n.collectionSlug, n.item.name, n.item.id]) })
      );
    }
    {
      const h = await holdings.getMarketHoldings("@GateMax", { demo: false });
      const it = h?.nfts[0]?.item;
      check(
        "(a) …its item is the mint record's: asset id, owner, chain, mint time and price",
        it?.assetId === "GateHoldAsset1" &&
          it.owner?.handle === "gatemax" &&
          it.chain === "Solana" &&
          it.minted === true &&
          it.mintedIso === at(1).toISOString() &&
          it.mintPriceUsd === 1.25 &&
          it.imageUrl === A.avatarUrl,
        JSON.stringify(it)
      );
      const page = await items.getMarketItems(A.slug, { demo: false });
      const card = page?.items.find((i) => i.index === 0);
      check(
        "(a) …and it is the collection grid's own card (the grid answers source \"db\"): one object, same shape",
        page?.source === "db" && card != null && it != null && shape(card) === shape(it),
        `grid ${page?.source}: ${shape(card)}\nrow: ${shape(it)}`
      );
      check(
        "(a) …with NO itemOwnership gap (the piece is placed)",
        h != null && !fields(h).includes("itemOwnership"),
        JSON.stringify(fields(h))
      );
      const rows = nftRowsFrom(h?.nfts ?? []);
      check(
        `(a) …and the profile Holdings row links through collectionHref: "/diamonds/collection/${A.slug}"`,
        rows.length === 1 &&
          rows[0].collectionSlug === A.slug &&
          rows[0].count === 1 &&
          rows[0].href === `/diamonds/collection/${A.slug}`,
        JSON.stringify(rows)
      );
    }

    // (b) EVM legacy + (d) the fallback, one holder
    {
      const h = await holdings.getMarketHoldings("gateevm", { demo: false });
      const evm = h?.nfts.find((n) => n.collectionId === B.id);
      check(
        "(b) An EVM legacy piece (tokenId \"3\", no itemIndex) in a collection WITH a generated pool → the generated item at index 2, unchanged",
        evm != null &&
          evm.item.id === `${B.id}-gen-2` &&
          evm.item.index === 2 &&
          evm.item.name === `${B.name} #3` &&
          evm.item.rank === genRanks[2] &&
          evm.item.imageUrl === `https://gate.example/${B.id}/2.png` &&
          evm.item.owner?.handle === "gateevm" &&
          evm.item.assetId === "3" &&
          evm.collectionSlug === B.slug,
        JSON.stringify(evm)
      );
      const generated = await items.getMarketItem(B.slug, 2, false);
      check(
        "(b) …byte-for-byte the item getMarketItem serves for that index",
        generated != null && evm != null && shape(generated) === shape(evm.item),
        `${shape(generated)}\n${shape(evm?.item)}`
      );
      const part = h?.nfts.find((n) => n.collectionId === D.id);
      const direct = await items.getMarketItem(D.slug, 6, false);
      check(
        "(d) No item match (a partial generated pool, the mint recorded at index 6): getMarketItem answers null, and the row is built from the mint record itself",
        direct === null &&
          part != null &&
          part.collectionSlug === D.slug &&
          part.item.id === `${D.id}:6` &&
          part.item.name === `${D.name} #7` &&
          part.item.assetId === "GateHoldAsset3" &&
          part.item.owner?.handle === "gateevm" &&
          part.item.chain === "Solana" &&
          part.item.minted === true &&
          part.item.mintedIso === at(3).toISOString() &&
          part.item.imageUrl === D.avatarUrl &&
          part.valueUsd === null,
        JSON.stringify({ direct, part })
      );
      check(
        "(b)+(d) …two rows, ranked piece first, and no itemOwnership gap",
        h != null &&
          h.nfts.length === 2 &&
          h.nfts[0].collectionId === B.id &&
          !fields(h).includes("itemOwnership"),
        JSON.stringify(h && { nfts: h.nfts.map((n) => n.item.id), gaps: fields(h) })
      );
    }

    // (c) unplaceable
    {
      const h = await holdings.getMarketHoldings("gateorphan", { demo: false });
      check(
        "(c) A mint with neither itemIndex nor tokenId is not rendered, and is counted: the itemOwnership gap is attached",
        h != null && h.nfts.length === 0 && fields(h).includes("itemOwnership") && h.source === "derived",
        JSON.stringify(h && { nfts: h.nfts.length, gaps: fields(h), source: h.source })
      );
    }

    // (e) a Solana mint RECORDED at an index inside a generated pool:
    // getMarketItem finds the generated item, whose generated-path owner join
    // is EVM tokenId only. The row must still carry the held mint's owner,
    // asset, chain, time and price — and keep the generated art and rank.
    {
      const E = { id: "gate-hold-solpool", slug: "gate-hold-solpool", name: "Gate Hold Sol Pool", supply: 4, avatarUrl: null, minted: 1, createdById: "gate-creator" };
      T.collection.push(E);
      genRanks.forEach((rank, index) =>
        T.generatedItem.push({
          id: `${E.id}-gen-${index}`,
          collectionId: E.id,
          index,
          traits: {},
          rarityScore: 10 - rank,
          rarityRank: rank,
          imageUrl: `https://gate.example/${E.id}/${index}.png`,
          createdAt: at(index),
        })
      );
      const solW = "GateSolPoolWa11et111111111111111111111111111";
      handleOf.set(solW, "gatesolpool");
      T.user.push({ id: "gatesolpool", username: "gatesolpool", greenDiamonds: BigInt(0), embeddedWalletAddress: solW, walletAddress: null });
      T.mint.push(mint(E.id, "SOLANA", 1, null, solW, 5));
      const h = await holdings.getMarketHoldings("gatesolpool", { demo: false });
      const row = h?.nfts[0];
      check(
        "(e) A Solana mint recorded at index 1 INSIDE a generated pool → the generated piece at index 1, carrying the held mint: owner, minted, asset, chain, time, price",
        h != null &&
          h.nfts.length === 1 &&
          row?.collectionSlug === E.slug &&
          row.item.id === `${E.id}-gen-1` &&
          row.item.index === 1 &&
          row.item.rank === genRanks[1] &&
          row.item.imageUrl === `https://gate.example/${E.id}/1.png` &&
          row.item.owner?.handle === "gatesolpool" &&
          row.item.minted === true &&
          row.item.assetId === "GateHoldAsset5" &&
          row.item.chain === "Solana" &&
          row.item.mintedIso === at(5).toISOString() &&
          row.item.mintPriceUsd === 1.25 &&
          row.valueUsd === null &&
          !fields(h).includes("itemOwnership"),
        JSON.stringify(h && { nfts: h.nfts, gaps: fields(h) })
      );
    }

    // (f) the caps are a budget, not a blocker: placeable pieces spread over
    // more collections than NFT_COLLECTION_CAP (8) never raise the gap.
    {
      const manyW = "GateManyWa11et1111111111111111111111111111111";
      handleOf.set(manyW, "gatemany");
      T.user.push({ id: "gatemany", username: "gatemany", greenDiamonds: BigInt(0), embeddedWalletAddress: manyW, walletAddress: null });
      for (let n = 0; n < 9; n++) {
        const col = { id: `gate-hold-many-${n}`, slug: `gate-hold-many-${n}`, name: `Gate Hold Many ${n}`, supply: 10, avatarUrl: null };
        T.collection.push(col);
        T.mint.push(mint(col.id, "SOLANA", 0, null, manyW, 10 + n));
      }
      const h = await holdings.getMarketHoldings("gatemany", { demo: false });
      check(
        "(f) Nine collections, every held mint recorded at an index → rows for the capped eight, and NO itemOwnership gap",
        h != null && h.nfts.length === 8 && !fields(h).includes("itemOwnership"),
        JSON.stringify(h && { nfts: h.nfts.length, gaps: fields(h) })
      );
    }
  } finally {
    for (const k of Object.keys(require.cache)) if (!before.has(k)) delete require.cache[k];
  }
}

// ─────────────────────────────────────────────────────────────────────────
// §G runs LAST: it stubs the offers route's I/O modules in the require cache,
// and nothing after it may load the real ones.
async function sectionG() {
  section("§G  The offers route, executed: Demo off never says \"preview\"");
  // The route's real GET and POST handlers run; only their I/O is stubbed —
  // the DB, the session, the demo cookie, the key lookup, the trait counts
  // and the bidder identities. The switch is read per request from `demo`.
  let demo = false;
  const stub = (rel: string, exports: Record<string, unknown>) => {
    const p = require.resolve(join(ROOT, "src", rel));
    require.cache[p] = { id: p, filename: p, loaded: true, exports } as unknown as NodeJS.Module;
  };
  const so = require.resolve("server-only");
  require.cache[so] = { id: so, filename: so, loaded: true, exports: {} } as unknown as NodeJS.Module;
  stub("lib/prisma", { prisma: { collection: { findUnique: async () => ({ supply: 1000 }) } } });
  stub("lib/auth", {
    getCurrentUser: async () => ({ id: "gate-viewer" }),
    requireUser: async () => ({ id: "gate-viewer" }),
  });
  stub("lib/demoModeServer", { getDemoMode: async () => demo });
  stub("lib/marketplace/collection", { resolveCollectionKey: async () => ({ id: "gate-offers-collection" }) });
  stub("lib/marketplace/items", { traitCounts: async () => ({ counts: new Map(), total: 0 }) });
  stub("lib/marketplace/identity", {
    identitiesForUsers: async () => new Map(),
    anonymousIdentity: () => ({ handle: null }),
  });
  const route = await import("../src/app/api/marketplace/collections/[key]/offers/route");
  const ctx = () => ({ params: Promise.resolve({ key: "gat-robinhood-usd" }) });
  const get = async (d: boolean) => {
    demo = d;
    return JSON.stringify(await (await route.GET(new Request("http://gate/offers"), ctx())).json());
  };
  const post = async (d: boolean) => {
    demo = d;
    const req = new Request("http://gate/offers", {
      method: "POST",
      body: JSON.stringify({ scope: "collection", priceUsd: 10, durationDays: 7 }),
    });
    return JSON.stringify(await (await route.POST(req, ctx())).json());
  };
  const PREVIEW = "Offers are a preview";
  const LIVE = "Offers aren't live yet.";
  const leaks = (body: string) =>
    [
      body.includes(PREVIEW) && `"${PREVIEW}"`,
      /"mocked":true/.test(body) && "mocked=true",
      /"source":"mock"/.test(body) && 'source "mock"',
    ].filter(Boolean);
  const offersReason = (body: string, at: string[]) => {
    let o = JSON.parse(body) as Record<string, unknown>;
    for (const k of at) o = (o?.[k] ?? null) as Record<string, unknown>;
    const gaps = (o as unknown as { field: string; reason: string; mocked: boolean }[] | null) ?? [];
    return gaps.find((g) => g.field === "offers");
  };

  const offGet = await get(false);
  const offGap = offersReason(offGet, ["offers", "gaps"]);
  check(
    `GET, Demo off: no "${PREVIEW}", no mocked=true, no source "mock" anywhere in the payload`,
    leaks(offGet).length === 0 && JSON.parse(offGet).offers != null,
    `${leaks(offGet).join(", ")} in ${offGet.slice(0, 400)}`
  );
  check(
    `…and its offers gap reads exactly "${LIVE}" with mocked=false`,
    offGap?.reason === LIVE && offGap?.mocked === false,
    JSON.stringify(offGap)
  );
  const onGet = await get(true);
  const onGap = offersReason(onGet, ["offers", "gaps"]);
  check(
    "GET, Demo on: still the sample treatment — the preview line, mocked=true, source \"mock\", a seeded book",
    onGap?.reason.startsWith(PREVIEW) === true &&
      onGap?.mocked === true &&
      /"source":"mock"/.test(onGet) &&
      (JSON.parse(onGet).offers?.book?.length ?? 0) > 0,
    onGet.slice(0, 400)
  );
  const offPost = await post(false);
  check(
    `POST, Demo off: the write response carries no "${PREVIEW}" / mocked=true either`,
    leaks(offPost).length === 0 && JSON.parse(offPost).ok === true && offersReason(offPost, ["gaps"])?.reason === LIVE,
    offPost
  );
  const onPost = await post(true);
  check(
    "POST, Demo on: the write response keeps the preview line",
    offersReason(onPost, ["gaps"])?.reason.startsWith(PREVIEW) === true,
    onPost
  );
}

void (async () => {
  for (const [name, run] of [
    ["§B", sectionB],
    ["§C", sectionC],
    ["§D", sectionD],
    ["§E", async () => sectionE()],
    ["§H", sectionH],
    ["§I", sectionI],
    ["§J", sectionJ],
    ["§K", sectionK],
    ["§G", sectionG],
  ] as const) {
    try {
      await run();
    } catch (e) {
      check(`${name} ran without throwing`, false, e instanceof Error ? (e.stack ?? e.message) : String(e));
    }
  }
})().finally(() => {
  if (missing.size > 0) {
    console.log(`\nnot found: ${[...missing].join(", ")}`);
    failures += 1;
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures > 0) process.exit(1);
});

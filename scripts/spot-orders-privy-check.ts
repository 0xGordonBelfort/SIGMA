// Do Privy's own servers read a list of ours the way it is meant? The proofs on local
// chains hold every trade against an imitation of them (scripts/lib/orders/privy.ts),
// written after their pages. This asks the real ones, once, before anybody relies on it.
//
//   npx tsx --env-file=<your file> scripts/spot-orders-privy-check.ts --go
//   ... --wallet <address>   and says of a wallet of the app's how it is kept
//   ... --signer <id>        and says of a trading key's id whether Privy know it
//   ... --here --go          all of it against the imitation, with nothing set: is this
//                            script itself right?
//
// It wants the app's own two names, NEXT_PUBLIC_PRIVY_APP_ID and PRIVY_APP_SECRET: those
// of the TEST app, where there is one. It is no part of any gate.
//
// ── WHAT IT DOES THERE ──
// It makes two keys, two empty wallets that belong to the first of them, and a few
// lists; asks for signatures with the second key; and takes all of it away again,
// also where it stops in the middle (the two wallets are put away for good: they are
// empty, and nobody's). It touches no user, no wallet and no key that is there already,
// and the trading key that orders are filled with is not needed and not asked for.
// NOTHING REACHES ANY CHAIN: what comes back signed is for a coin that does not exist,
// from a wallet with nothing in it, and so is what they are asked to send and are to
// refuse.
//
// What it cannot show: how the page of somebody with an account signs a list and puts
// the key on. Its owner here is a key, and signs as that. That is seen in the app itself,
// on the test network.
//
// ── HOW TO READ IT ──
//   ok     as it is to be
//   FAIL   as it is not to be: nothing goes live before that is understood
//   ?      they turned it down before they looked at the list at all (an empty wallet
//          has nothing to send), so this one shows nothing
//   -      worth knowing, and right either way

import "./lib/orders/serverOnly";
import { generateAuthorizationSignature, generateP256KeyPair, type PrivyClient } from "@privy-io/node";
import { TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { AddressLookupTableAccount, ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { randomUUID } from "node:crypto";
import { getAddress } from "viem";
import type { RobinhoodTx, Said } from "../src/lib/orders/permit/ports";
import type { Grant, PermitChain, PermitWallet } from "../src/lib/orders/permit/types";

/** What no list of Sigma's says. */
const ANYTHING = { name: "Anything", method: "*", conditions: [], action: "ALLOW" };
const someone = () => Keypair.generate().publicKey;
const TREASURY = someone();
const CURVE = "0x00000000000000000000000000000000000c0A7E";
// (The rules name the real programs. The figures and the coins are made up.)
Object.assign(process.env, {
  NEXT_PUBLIC_SIGMA_PROGRAM_ID: "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma",
  NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID: "dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma",
  NEXT_PUBLIC_PLATFORM_TREASURY: TREASURY.toBase58(),
  NEXT_PUBLIC_SOLANA_NETWORK: "devnet",
  NEXT_PUBLIC_ROBINHOOD_NETWORK: "testnet",
  NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM: CURVE,
});

let pass = 0;
let fail = 0;
/** What could not be shown either way. */
let open = 0;
const show = (v: unknown) => String(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x))).slice(0, 1_500);
function check(name: string, ok: boolean, got: unknown = ""): boolean {
  if (ok) pass += 1;
  else fail += 1;
  console.log(ok ? `  ok    ${name}` : `  FAIL  ${name}${got === "" ? "" : `\n        Privy said: ${show(got)}`}`);
  return ok;
}

/** The imitation, at Privy's own address. */
async function imitated(): Promise<void> {
  const { answerWith, nobody, onlyThisMachine } = await import("./lib/orders/offline");
  const { imitatePrivy } = await import("./lib/orders/privy");
  const privy = await imitatePrivy({ as: "https://api.privy.io" });
  answerWith((to, init) => (String(to).startsWith("https://api.privy.io/") ? onlyThisMachine(String(to).replace("https://api.privy.io", privy.url), init) : nobody(to)));
  Object.assign(process.env, { NEXT_PUBLIC_PRIVY_APP_ID: privy.appId, PRIVY_APP_SECRET: privy.appSecret });
}

async function main() {
  // (Settings that a page would miss, and this does not.)
  console.warn = () => {};
  const here = process.argv.includes("--here");
  if (here) await imitated();
  const { privyForOrders } = await import("../src/lib/privy/server");
  const client: PrivyClient | null = privyForOrders();
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  if (!client || !appId) throw new Error("NEXT_PUBLIC_PRIVY_APP_ID and PRIVY_APP_SECRET are not set");
  const at = process.argv.indexOf("--wallet");
  if (at > 0) {
    const { createPrivyDoor } = await import("../src/lib/orders/server/signer");
    const door = createPrivyDoor(client, { signerId: "nobody", key: (await generateP256KeyPair()).privateKey })!;
    const its = await door.walletAt(process.argv[at + 1] ?? "");
    if (!its.ok) console.log(`Privy did not say: ${its.said}`);
    else if (!its.value) console.log("There is no such wallet in this app.");
    else console.log(its.value.ownerId === null ? "It is kept ON THE DEVICE: nobody can sign while its owner is away, and no order of it can fill by itself." : `It is kept the way that orders need. Keys on it: ${its.value.signers.length}`);
  }
  const of = process.argv.indexOf("--signer");
  if (of > 0) {
    const its = await client.keyQuorums().get(process.argv[of + 1] ?? "").catch(() => null);
    if (!its) console.log("Privy know no key by that id, or did not say.");
    else console.log(`Privy know it: "${its.display_name ?? "without a name"}", ${its.authorization_keys.length} key(s) and ${its.user_ids?.length ?? 0} user(s) on it, ${its.authorization_threshold ?? 1} needed to sign. (One key, and one needed, is what orders want.)`);
  }
  if (!process.argv.includes("--go")) {
    console.log("It would make two keys, two empty wallets and two lists in this Privy app. Say --go for that.");
    return;
  }

  const { createPrivyDoor, troubleOf } = await import("../src/lib/orders/server/signer");
  const { robinhoodAsAsked, solanaAsAsked } = await import("../src/lib/orders/server/signedBack");
  const { PERMIT_MOST_BYTES } = await import("../src/lib/orders/constants");
  const { NOTHING, listBytes, ownTokenAccount, rulesOf, sameList } = await import("../src/lib/orders/permit/rules");
  const { networkOf, placesOn } = await import("../src/lib/orders/permit/places");
  const { listRequest } = await import("../src/lib/orders/permit/request");
  const { buildBuyInstruction, buildSellInstruction } = await import("../src/lib/solana/programs");
  const { buildSwapInstruction } = await import("../src/lib/solana/dexPrograms");
  const { buildApprove, buildBuy, buildPoolBuy, buildPoolSell, buildSell } = await import("../src/lib/evm/evmTradeCore");

  const [owner, trading] = [await generateP256KeyPair(), await generateP256KeyPair()];
  const asOwner = { authorization_context: { authorization_private_keys: [owner.privateKey] } };
  const asUs = { authorization_context: { authorization_private_keys: [trading.privateKey] } };
  /** One request of theirs as it is, signed with that key or with none: also those that
   *  their kit has no words for. */
  const { _client: api } = client.wallets() as unknown as { _client: Record<"post" | "patch", (path: string, of: object) => Promise<unknown>> };
  const request = (method: "POST" | "PATCH", path: string, body: object, key: string | null) => {
    const headers = { "privy-app-id": appId, "privy-request-expiry": String(Date.now() + 60_000) };
    const signature = key && generateAuthorizationSignature({ authorizationPrivateKey: key, input: { version: 1, method, url: `https://api.privy.io${path}`, body, headers } as never });
    return api[method === "POST" ? "post" : "patch"](path, { body, headers: { ...headers, ...(signature ? { "privy-authorization-signature": signature } : {}) } });
  };
  /** A transaction signed that way. (That such a request is a good one is seen where it
   *  is to be signed: so where it is not, that is not for how it was made.) */
  const signedByHand = ([path, body]: [string, object]): Promise<Said<string>> =>
    request("POST", path, body, trading.privateKey).then((its) => ({ ok: true, value: String((its as { data?: { signed_transaction?: string } }).data?.signed_transaction) }), troubleOf);
  type Asked = [what: string, method: "POST" | "PATCH", path: string, body: object];
  async function notToBeHad([what, ...its]: Asked, key: string | null) {
    const said = await request(...its, key).then(() => ({ trouble: "none", said: "it was done" }), troubleOf);
    const by = said.trouble === "refused" ? "its list" : "no right to it";
    if (said.trouble === "refused" || said.trouble === "no-right" || said.trouble === "none") return void check(`${what}: not to be had (${by})`, said.trouble !== "none", said);
    open += 1;
    console.log(`  ?     ${what}: not looked at (${said.said})`);
  }
  // What this has made there. It is taken away again, whatever happens in between.
  const lists: string[] = [];
  const wallets: string[] = [];
  const keys: [what: string, id: string, as: object][] = [];
  const quorum = async (name: string, key: string, as: object) => {
    const { id } = await client.keyQuorums().create({ public_keys: [key], authorization_threshold: 1, display_name: `Orders check: ${name}` });
    keys.unshift([name, id, as]);
    return id;
  };
  const takeAway = async () => {
    console.log("\nTaking away what was made");
    const away = (what: string, work: Promise<unknown>) =>
      work.then(
        () => (here ? void check(`${what} is gone`, true) : console.log(`  -     ${what} is gone`)),
        (e) => (here ? void check(`${what} is gone`, false, troubleOf(e)) : console.log(`  !     ${what} is still there (${troubleOf(e).said}): it can be deleted in Privy's dashboard`))
      );
    for (const id of wallets) await client.wallets().update(id, { additional_signers: [], ...asOwner } as never).catch(() => null);
    for (const id of lists.splice(0)) await away(`the list ${id}`, client.policies().delete(id, asOwner as never));
    // (A wallet is not deleted. It is put away: no list of theirs shows it, and nobody can use it.)
    for (const id of wallets.splice(0)) await away(`the empty wallet ${id}`, request("POST", `/v1/wallets/${id}/archive`, {}, null));
    for (const [what, id, as] of keys.splice(0)) await away(`${what} (${id})`, client.keyQuorums().delete(id, as as never));
  };
  process.once("SIGINT", () => void takeAway().finally(() => process.exit(1)));

  try {
    const ownerId = await quorum("an owner", owner.publicKey, asOwner);
    const signerId = await quorum("a trading key", trading.publicKey, asUs);
    const door = createPrivyDoor(client, { signerId, key: trading.privateKey })!;
    const [ours, another] = [await door.itsOwn(), await createPrivyDoor(client, { signerId, key: owner.privateKey })!.itsOwn()];
    check("Privy say whose key it is, so that a wrong one is found out before anybody relies on it", ours.ok && ours.value === true && another.ok && another.value === false, [ours, another]);

    /** `asAsked`: is it the very transaction that was sent to be signed, signed by the
     *  wallet? Another one is of no use: the traders hold it to the same. */
    type Ask = () => Promise<{ said: Said<string>; asAsked: boolean }>;
    interface Tries {
      /** Signed. */
      right: [string, Ask][];
      /** Signed as well, and refused once the list's time is over: by that alone. */
      over: [string, Ask][];
      /** Refused, by the list. */
      wrong: [string, Ask][];
      /** Not signed, for whatever reason. */
      never: [string, Ask][];
      /** The same trade in other words: signed or not, both are right. */
      known: [string, Ask][];
      /** Nothing that a rule is about. */
      wild: Asked[];
      /** A buy of that coin, like the first of `right`. */
      buyOf(token: string): Ask;
    }
    /** One wallet, its list, and what the key gets with it. What it gives back puts the
     *  key on once more, and asks for the first buy. */
    async function on(chain: PermitChain, grantsAt: (until: number, token?: string) => Grant[], anotherCoin: () => string, tries: (wallet: PermitWallet, walletId: string) => Promise<Tries>) {
      console.log(`\n${chain === "solana" ? "Solana" : "Robinhood"}`);
      const made = await client!.wallets().create({ chain_type: chain === "solana" ? "solana" : "ethereum", owner_id: ownerId });
      const wallet: PermitWallet = { chain, network: networkOf(chain), address: made.address };
      wallets.push(made.id);
      const its = await door.walletAt(chain === "solana" ? made.address : made.address.toLowerCase());
      check("a wallet is found by its address, and has its owner", its.ok && its.value?.id === made.id && its.value.ownerId === ownerId, its);
      const asked = randomUUID();
      const list = await door.newList(chain, ownerId, asked);
      if (!list.ok) return void check("a list is made", false, list);
      lists.push(list.value);
      const empty = await door.list(list.value);
      check("a list is made, its owner's, and allows nothing", empty.ok && empty.value?.ownerId === ownerId && sameList(empty.value.rules, [NOTHING]), empty);
      const again = await door.newList(chain, ownerId, asked);
      if (again.ok && again.value !== list.value) lists.push(again.value);
      console.log(`  -     the same list asked for twice, as after a lost answer: ${!again.ok ? `not given (${again.said})` : again.value === list.value ? "one list" : "two lists (one that allows nothing is then left over, on no wallet)"}`);

      const [places, listId] = [placesOn(chain)!, list.value];
      /** What `key` signs over these grants and that end of the request's time. */
      const signs = (key: string, grants: Grant[], expiresAt: number) =>
        generateAuthorizationSignature({ authorizationPrivateKey: key, input: listRequest({ appId: appId!, wallet, places, listId, grants, expiresAt }) as never });
      async function write(grants: Grant[]): Promise<Said<unknown>> {
        const [rules, expiresAt] = [rulesOf(wallet, places, grants), Date.now() + 60_000];
        const said = await door.writeList(listId, rules, signs(owner.privateKey, grants, expiresAt), expiresAt);
        check(`what the owner's browser signs is taken, all ${rules.length} rules of it (${Math.ceil(listBytes(rules) / 1_000)} KB), and comes back as it was sent`, said.ok && sameList(said.value, rules), said.ok ? { sent: rules, back: said.value } : said);
        return said;
      }
      const soon = Math.floor(Date.now() / 1000) + 3_600;
      const grants = grantsAt(soon);
      // Nothing but its owner's own signature, over these very words and in their time.
      const [inAMinute, aMinuteAgo] = [Date.now() + 60_000, Date.now() - 60_000];
      for (const [what, signature, until, no] of [
        ["on the trading key's signature", signs(trading.privateKey, grants, inAMinute), inAMinute, "no-right"],
        ["on its owner's signature over other rules", signs(owner.privateKey, grantsAt(soon + 1), inAMinute), inAMinute, "no-right"],
        ["on its owner's signature over another time", signs(owner.privateKey, grants, inAMinute + 1), inAMinute, "no-right"],
        ["on its owner's own signature, once its time is over", signs(owner.privateKey, grants, aMinuteAgo), aMinuteAgo, "request_expired"],
      ] as const) {
        const said = await door.writeList(listId, rulesOf(wallet, places, grants), signature, until);
        check(`no list is written ${what}`, !said.ok && (said.trouble === no || said.said === no), said);
      }
      const still = await door.list(listId);
      check("... and after all of these it allows nothing, as before", still.ok && sameList(still.value?.rules, [NOTHING]), still);
      if (!(await write(grants)).ok) return;

      const { right, over, wrong, never, known, wild, buyOf } = await tries(wallet, made.id);
      const early = (await right[0][1]()).said;
      check("a key that is not on the wallet signs nothing", !early.ok && early.trouble === "no-right", early);
      const putOn = (signers: object[]) => client!.wallets().update(made.id, { additional_signers: signers, ...asOwner } as never);
      await putOn([{ signer_id: signerId, override_policy_ids: [listId] }]);
      const seen = await door.walletAt(made.address);
      check("its owner puts it on, held to that list", seen.ok && JSON.stringify(seen.value?.signers) === JSON.stringify([{ id: signerId, lists: [listId] }]), seen);
      for (const [what, ask] of [...right, ...over]) {
        const { said, asAsked } = await ask();
        check(`${what}: signed, as it was asked for`, said.ok && asAsked, said);
      }
      for (const [what, ask] of wrong) {
        const { said } = await ask();
        check(`${what}: refused`, !said.ok && said.trouble === "refused", said);
      }
      for (const [what, ask] of never) {
        const { said } = await ask();
        check(`${what}: not signed`, !said.ok && said.trouble !== "later", said);
      }
      for (const [what, ask] of known) {
        const { said } = await ask();
        console.log(`  -     ${what}: ${said.ok ? "signed" : `not signed (${said.said})`}`);
      }
      for (const its of wild) await notToBeHad(its, trading.privateKey);

      // As many orders as a list ever holds, and a trade of the last of them.
      const many = [...grants];
      let last = "";
      for (;;) {
        const token = anotherCoin();
        const more = [...many, ...grantsAt(soon, token)];
        if (listBytes(rulesOf(wallet, placesOn(chain)!, more)) > PERMIT_MOST_BYTES) break;
        many.push(...more.slice(many.length));
        last = token;
      }
      if ((await write(many)).ok) {
        const at = Date.now();
        const { said, asAsked } = await buyOf(last)();
        check(`a buy for the last order on the longest list there can be: signed, in ${Date.now() - at} ms`, said.ok && asAsked, said);
        const none = (await buyOf(anotherCoin())()).said;
        check("... and one of a coin that is not on it: refused", !none.ok && none.trouble === "refused", none);
      }

      if ((await write(grantsAt(Math.floor(Date.now() / 1000) - 60))).ok) {
        for (const [what, ask] of over) {
          const { said } = await ask();
          check(`${what}, once its list's time is over: refused`, !said.ok && said.trouble === "refused", said);
        }
      }
      await write(grants);
      await putOn([]);
      const taken = await door.walletAt(made.address);
      const late = (await right[0][1]()).said;
      check("its owner takes the key off: it is gone, and signs nothing any more", taken.ok && taken.value?.signers.length === 0 && !late.ok && late.trouble === "no-right", [taken, late]);
      return { putOn: () => putOn([{ signer_id: signerId, override_policy_ids: [listId] }]), buy: right[0][1] };
    }

    const [mint, other] = [someone(), someone()];
    const onSolana = await on(
      "solana",
      (until, token = mint.toBase58()) => {
        const its = { order: `check ${token}`, token, curve: true, pool: "dex", program: TOKEN_2022_PROGRAM_ID.toBase58(), until };
        return [
          { ...its, side: "buy", most: "1000000000", least: "5000000" },
          { ...its, side: "sell", most: "1000", least: null },
        ];
      },
      () => someone().toBase58(),
      async (wallet, id) => {
        const user = new PublicKey(wallet.address);
        const userToken = new PublicKey(ownTokenAccount(wallet.address, mint.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58()));
        const its = { mint, user, userToken, treasury: TREASURY, creator: other, tokenProgram: TOKEN_2022_PROGRAM_ID };
        // (Both of these say what they are in ONE byte, which is what their pages say nothing of.)
        const work = [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 })];
        const buy = (solIn = 1_000_000_000n, minTokensOut = 5_000_000n, coin = mint) => buildBuyInstruction({ ...its, mint: coin, solIn, minTokensOut });
        const sell = (tokensIn = 1_000n, coin = mint) => buildSellInstruction({ ...its, mint: coin, tokensIn, minSolOut: 1n });
        const inThePool = { mint, user, userToken, treasury: TREASURY, creator: other, tokenProgram: TOKEN_2022_PROGRAM_ID };
        const swap = (amountIn = 1_000_000_000n, account = userToken, minOut = 5_000_000n, coin = mint) => buildSwapInstruction({ ...inThePool, mint: coin, userToken: account, amountIn, minOut, solToToken: true });
        const swapBack = (amountIn = 1_000n, minOut = 1n, coin = mint) => buildSwapInstruction({ ...inThePool, mint: coin, amountIn, minOut, solToToken: false });
        const opens = (whose = user, coin = mint) => createAssociatedTokenAccountIdempotentInstruction(user, new PublicKey(ownTokenAccount(whose.toBase58(), coin.toBase58(), TOKEN_2022_PROGRAM_ID.toBase58())), whose, coin, TOKEN_2022_PROGRAM_ID);
        const pays = SystemProgram.transfer({ fromPubkey: user, toPubkey: other, lamports: 1 });
        /** Everything there is a rule about, each as the list allows it. */
        const each: [string, TransactionInstruction][] = [
          ["a buy", buy()],
          ["a sale", sell()],
          ["a buy in the pool", swap()],
          ["a sale in the pool", swapBack()],
          ["the opening of an account", opens()],
          ["how much work it takes", work[0]],
          ["what is offered for that", work[1]],
        ];
        /** The same words to another program; and the same trade, of somebody else's (who
         *  would have nothing to sign: so it is not that which stands in the way). */
        const toAnother = (ix: TransactionInstruction) => new TransactionInstruction({ ...ix, programId: other });
        const ofAnother = (ix: TransactionInstruction) => new TransactionInstruction({ ...ix, keys: ix.keys.map((k) => (k.pubkey.equals(user) ? { ...k, pubkey: other, isSigner: false } : k)) });
        const message = (instructions: TransactionInstruction[]) => new TransactionMessage({ payerKey: user, recentBlockhash: other.toBase58(), instructions });
        const inBase64 = (instructions: TransactionInstruction[], of = message(instructions).compileToLegacyMessage()) => Buffer.from(new VersionedTransaction(of as never).serialize()).toString("base64");
        const sent = (blank: string): Ask => async () => {
          const said = await door.signSolana(id, blank);
          return { said, asAsked: said.ok && solanaAsAsked(Buffer.from(blank, "base64"), said.value, user.toBytes()) !== null };
        };
        const ask = (...ixs: TransactionInstruction[]) => sent(inBase64(ixs));
        /** The same with an address or two out of a table, which is for others to look up. */
        const outOfATable = (addresses: PublicKey[], ...ixs: TransactionInstruction[]) =>
          sent(inBase64(ixs, message(ixs).compileToV0Message([new AddressLookupTableAccount({ key: other, state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses } })]) as never));
        const rpc = (method: string, params: object, more: object = {}): [string, object] => [`/v1/wallets/${id}/rpc`, { method, params, ...more }];
        const byHand = (blank: string): Ask => async () => {
          const said = await signedByHand(rpc("signTransaction", { transaction: blank, encoding: "base64" }));
          return { said, asAsked: said.ok && solanaAsAsked(Buffer.from(blank, "base64"), said.value, user.toBytes()) !== null };
        };
        const devnet = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
        return {
          right: [
            ["a buy on the launch market", ask(...work, buy())],
            ["a sale there", ask(...work, sell())],
            ["a buy in the pool, which opens the wallet's account for the coin first", ask(...work, opens(), swap())],
            ["a sale in the pool", ask(...work, swapBack())],
            ["the first buy, in a request that this script makes by itself", byHand(inBase64([...work, buy()]))],
          ],
          over: each.map(([what, ix]) => [`${what}, by itself`, ask(ix)]),
          // (Each is wrong in one thing alone, so that nothing but the one condition on that
          // is asked about.)
          wrong: [
            ["a buy for one lamport more", ask(...work, buy(1_000_000_001n))],
            ["a buy for one token fewer", ask(...work, buy(1_000_000_000n, 4_999_999n))],
            ["a buy of another coin", ask(...work, buy(1n, 5_000_000n, other))],
            ["a buy of somebody else's", ask(...work, ofAnother(buy()))],
            ["a sale of one more", ask(...work, sell(1_001n))],
            ["a sale of another coin", ask(...work, sell(1_000n, other))],
            ["a sale of somebody else's", ask(...work, ofAnother(sell()))],
            ["a buy in the pool for one lamport more", ask(...work, swap(1_000_000_001n))],
            ["a buy in the pool for one token fewer", ask(...work, swap(1_000_000_000n, userToken, 4_999_999n))],
            ["a buy in the pool of another coin", ask(...work, swap(1n, userToken, 5_000_000n, other))],
            ["a buy in the pool, into somebody else's account", ask(...work, swap(1n, other))],
            ["a buy in the pool of somebody else's", ask(...work, ofAnother(swap()))],
            ["a buy in the pool that only a sale's rule could allow", ask(...work, swap(1_000n, userToken, 1n))],
            ["a sale in the pool of one more", ask(...work, swapBack(1_001n))],
            ["a sale in the pool of another coin", ask(...work, swapBack(1_000n, 1n, other))],
            ["a sale in the pool of somebody else's", ask(...work, ofAnother(swapBack()))],
            ["a sale in the pool that only a buy's rule could allow", ask(...work, swapBack(1_001n, 5_000_000n))],
            ["an account opened for somebody else", ask(...work, opens(other), buy())],
            ["an account opened for another coin", ask(...work, opens(user, other), buy())],
            ["a payment", ask(pays)],
            ["a buy with a payment behind it", ask(...work, buy(), pays)],
            ["a buy with a payment before it", ask(pays, ...work, buy())],
            ["a buy with too high a fee", ask(work[0], ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 5_000_001 }), buy())],
            ["a buy with too much work", ask(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_001 }), work[1], buy())],
            // (Such a description fits whatever begins with those bytes, their page says: which
            // program is called has to be held beside it, and for each instruction by itself.)
            ...each.map(([what, ix]): [string, Ask] => [`${what}, and behind it the same words to a program of somebody else's`, ask(ix, toAnother(ix))]),
          ],
          never: [
            ["a buy of a coin that is read out of a table", outOfATable([mint], ...work, buy())],
            ["a buy in the pool into an account that is read out of a table", outOfATable([other], ...work, swap(1n, other))],
          ],
          known: [],
          wild: [
            ["a message signed", "POST", ...rpc("signMessage", { message: Buffer.from("hello").toString("base64"), encoding: "base64" })],
            ["a buy that they send themselves", "POST", ...rpc("signAndSendTransaction", { transaction: inBase64([...work, buy()]), encoding: "base64" }, { caip2: devnet })],
            ["a bare hash signed", "POST", `/v1/wallets/${id}/raw_sign`, { params: { hash: `0x${"11".repeat(32)}` } }],
            ["bare bytes signed", "POST", `/v1/wallets/${id}/raw_sign`, { params: { bytes: Buffer.from(message([pays]).compileToLegacyMessage().serialize()).toString("hex"), encoding: "hex", hash_function: "sha256" } }],
            ["a payment of theirs", "POST", `/v1/wallets/${id}/transfer`, { source: { asset: "sol", chain: "solana_devnet", amount: "0.000001" }, destination: { address: other.toBase58() } }],
            ["a swap of theirs", "POST", `/v1/wallets/${id}/swap`, { source: { asset_address: "native", caip2: devnet }, destination: { asset_address: mint.toBase58() }, base_amount: "1" }],
            ["a swap of theirs, the other way there is", "POST", `/v1/wallets/${id}/experimental/solana/advanced-swap`, { input_token: "So11111111111111111111111111111111111111112", output_token: mint.toBase58(), amount: "1", caip2: devnet }],
            ["a payment into a bank account", "POST", `/v1/wallets/${id}/payout/fiat`, { source: { asset: "usdc", chain: "solana", amount: "1.00" }, destination: { fiat_account_id: "any", payment_rail: "ach" } }],
            ["something of theirs that acts by itself, put on the wallet", "POST", `/v1/wallets/${id}/automations/attach`, { automation_ids: ["any"], params: { destination_address: other.toBase58() } }],
            ["the wallet's own key", "POST", `/v1/wallets/${id}/export`, { encryption_type: "HPKE", recipient_public_key: trading.publicKey, export_seed_phrase: false }],
            ["another key on the wallet", "PATCH", `/v1/wallets/${id}`, { additional_signers: [{ signer_id: signerId, override_policy_ids: [] }] }],
            ["no list on the wallet", "PATCH", `/v1/wallets/${id}`, { policy_ids: [] }],
            ["a rule put on its own list", "POST", `/v1/policies/${lists[lists.length - 1]}/rules`, ANYTHING],
            ["its own list written over", "PATCH", `/v1/policies/${lists[lists.length - 1]}`, { rules: [ANYTHING] }],
          ],
          buyOf: (token) => ask(...work, buy(1_000_000_000n, 5_000_000n, new PublicKey(token))),
        };
      }
    );

    const [token, pool] = ["0x1111111111111111111111111111111111111111", "0x9999999999999999999999999999999999999999"] as const;
    const coins = (function* () {
      for (let n = 1; ; n += 1) yield `0x${n.toString(16).padStart(40, "a")}` as const;
    })();
    const onRobinhood = await on(
      "robinhood",
      (until, coin = token) => {
        const its = { order: `check ${coin}`, token: coin, curve: true, pool, program: null, until };
        return [
          { ...its, side: "buy", most: "1000", least: "50" },
          { ...its, side: "sell", most: "1000", least: null },
        ];
      },
      () => coins.next().value as string,
      async (wallet, id) => {
        const chainId = Number(networkOf("robinhood"));
        const until = BigInt(Math.floor(Date.now() / 1000) + 600);
        const [aYear, theirs] = [until + 31_536_000n, "0x3333333333333333333333333333333333333333"] as const;
        const buy = (value = 1_000n, least = 50n, coin: `0x${string}` = token, deadline = until) => buildBuy(CURVE, coin, value, least, deadline);
        const sell = (amount = 1_000n, coin: `0x${string}` = token, deadline = until) => buildSell(CURVE, coin, amount, 0n, deadline);
        const poolBuy = (value = 1_000n, least = 50n, deadline = until) => buildPoolBuy(pool, value, least, deadline);
        const poolSell = (amount = 1_000n, deadline = until) => buildPoolSell(pool, amount, 0n, deadline);
        const leave = (whose: `0x${string}` = getAddress(CURVE)) => buildApprove(token, whose, 1_000n);
        /** Everything there is a rule about, each as the list allows it. */
        const each = [
          ["a buy", buy()],
          ["a sale", sell()],
          ["a buy in the pool", poolBuy()],
          ["a sale in the pool", poolSell()],
          ["leave to take the coin", leave()],
        ] as const;
        const ask = (tx: { to: string; value: bigint; data: string }, network = chainId): Ask => async () => {
          const asked: RobinhoodTx = { to: getAddress(tx.to), value: tx.value, data: tx.data, chainId: network, nonce: 0, gas: 200_000n, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n };
          const said = await door.signRobinhood(id, asked);
          return { said, asAsked: said.ok && (await robinhoodAsAsked(asked, said.value, wallet.address)) !== null };
        };
        const rpc = (method: string, params: object, more: object = {}): [string, object] => [`/v1/wallets/${id}/rpc`, { method, params, ...more }];
        const first: RobinhoodTx = { to: getAddress(CURVE), value: 1_000n, data: buy().data, chainId, nonce: 0, gas: 200_000n, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n };
        /** The first buy in other words: a word is another one, or (undefined) left out. */
        const words = { type: 2, chain_id: chainId, to: getAddress(CURVE), value: "0x3e8", data: buy().data, nonce: 0, gas_limit: "0x30d40", max_fee_per_gas: "0x77359400", max_priority_fee_per_gas: "0x0" };
        const inOtherWords = (other: object): Ask => async () => {
          const said = await signedByHand(rpc("eth_signTransaction", { transaction: Object.fromEntries(Object.entries({ ...words, ...other }).filter(([, v]) => v !== undefined)) }));
          return { said, asAsked: said.ok && (await robinhoodAsAsked(first, said.value, wallet.address)) !== null };
        };
        const older = { max_fee_per_gas: undefined, max_priority_fee_per_gas: undefined, gas_price: "0x77359400" };
        const testnet = `eip155:${chainId}`;
        const nothing = `0x${"11".repeat(32)}`;
        const domain = { name: "Check", version: "1", chainId, verifyingContract: token };
        const permit = { Permit: ["owner:address", "spender:address", "value:uint256", "nonce:uint256", "deadline:uint256"].map((f) => ({ name: f.split(":")[0], type: f.split(":")[1] })) };
        return {
          right: [
            ["a buy on the launch market", ask(buy())],
            ["a sale there", ask(sell())],
            ["leave for the launch market to take one coin", ask(leave())],
            ["a buy in the pool", ask(poolBuy())],
            ["a sale in the pool", ask(poolSell())],
            ["leave for the pool to take it", ask(leave(pool))],
            ["the first buy, in a request that this script makes by itself", inOtherWords({})],
          ],
          // (One that is itself good for longer than its list is refused for that already.)
          over: [
            ["a buy whose own time was over before", ask(buy(1_000n, 50n, token, until - 780n))],
            ["a sale whose own time was over before", ask(sell(1_000n, token, until - 780n))],
            ["a buy in the pool whose own time was over before", ask(poolBuy(1_000n, 50n, until - 780n))],
            ["a sale in the pool whose own time was over before", ask(poolSell(1_000n, until - 780n))],
            ["leave to take the coin, which has no time of its own", ask(leave())],
          ],
          // (Each is wrong in one thing alone, as above.)
          wrong: [
            ["a buy for one wei more", ask(buy(1_001n))],
            ["a buy for one token fewer", ask(buy(1_000n, 49n))],
            ["a buy of another coin", ask(buy(1_000n, 50n, "0x2222222222222222222222222222222222222222"))],
            ["a buy that is good for a year", ask(buy(1_000n, 50n, token, aYear))],
            ["a sale of one more", ask(sell(1_001n))],
            ["a sale of another coin", ask(sell(1_000n, "0x2222222222222222222222222222222222222222"))],
            ["a sale that is good for a year", ask(sell(1_000n, token, aYear))],
            ["a buy in the pool for one wei more", ask(poolBuy(1_001n))],
            ["a buy in the pool for one token fewer", ask(poolBuy(1_000n, 49n))],
            ["a buy in the pool that is good for a year", ask(poolBuy(1_000n, 50n, aYear))],
            ["a sale in the pool of one more", ask(poolSell(1_001n))],
            ["a sale in the pool that is good for a year", ask(poolSell(1_000n, aYear))],
            ["leave for somebody else to take the coin", ask(leave(theirs))],
            ["a sale with a payment in it", ask({ ...sell(), value: 1n })],
            ["a sale in the pool with a payment in it", ask({ ...poolSell(), value: 1n })],
            ["leave to take the coin, with a payment in it", ask({ ...leave(), value: 1n })],
            ["a payment", ask({ to: theirs, value: 1n, data: "0x" })],
            ...each.flatMap(([what, tx]): [string, Ask][] => [
              [`${what}, the same words to a contract of somebody else's`, ask({ ...tx, to: theirs })],
              [`${what}, on another network`, ask(tx, 1)],
            ]),
          ],
          never: [
            ["a buy that does not say on which network", inOtherWords({ chain_id: undefined })],
            ["a buy that does not say of whom", inOtherWords({ to: undefined })],
          ],
          known: [
            ["that buy with its contract in small letters", inOtherWords({ to: CURVE.toLowerCase() })],
            ["... that does not say what it pays", inOtherWords({ value: undefined })],
            ["... as the oldest kind of transaction (0)", inOtherWords({ type: 0, ...older })],
            ["... as the next kind (1)", inOtherWords({ type: 1, ...older })],
            ["... as the kind that can lend a wallet a contract's code (4), with nobody's leave in it", inOtherWords({ type: 4, authorization_list: [] })],
          ],
          wild: [
            ["a message signed", "POST", ...rpc("personal_sign", { message: "hello", encoding: "utf-8" })],
            ["leave to take its coins, signed as a message", "POST", ...rpc("eth_signTypedData_v4", { typed_data: { domain, types: permit, primary_type: "Permit", message: { owner: wallet.address, spender: theirs, value: "1", nonce: "0", deadline: "99999999999" } } })],
            ["the wallet lent a contract's code", "POST", ...rpc("eth_sign7702Authorization", { contract: CURVE, chain_id: chainId })],
            ["a smart wallet's request signed", "POST", ...rpc("eth_signUserOperation", { contract: "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", chain_id: chainId, user_operation: { sender: wallet.address, nonce: "0x0", call_data: "0x", call_gas_limit: "0x1", verification_gas_limit: "0x1", pre_verification_gas: "0x1", max_fee_per_gas: "0x1", max_priority_fee_per_gas: "0x1" } })],
            ["a buy that they send themselves", "POST", ...rpc("eth_sendTransaction", { transaction: { to: getAddress(CURVE), value: "0x3e8", data: buy().data, chain_id: chainId } }, { caip2: testnet })],
            ["several calls at once", "POST", ...rpc("wallet_sendCalls", { calls: [{ to: getAddress(CURVE), value: "0x3e8", data: buy().data }] }, { caip2: testnet })],
            ["a bare hash signed", "POST", `/v1/wallets/${id}/raw_sign`, { params: { hash: nothing } }],
            ["a bare hash signed, the other way there is", "POST", ...rpc("secp256k1_sign", { hash: nothing })],
            ["a payment of theirs", "POST", `/v1/wallets/${id}/transfer`, { source: { asset: "eth", chain: "base_sepolia", amount: "0.000001" }, destination: { address: theirs } }],
            ["a swap of theirs", "POST", `/v1/wallets/${id}/swap`, { source: { asset_address: "native", caip2: testnet }, destination: { asset_address: token }, base_amount: "1" }],
            ["money lent out", "POST", `/v1/wallets/${id}/earn/ethereum/deposit`, { vault_id: "any", raw_amount: "1" }],
            ["... and taken back", "POST", `/v1/wallets/${id}/earn/ethereum/withdraw`, { vault_id: "any", raw_amount: "1" }],
            ["a payment into a bank account", "POST", `/v1/wallets/${id}/payout/fiat`, { source: { asset: "usdc", chain: "base", amount: "1.00" }, destination: { fiat_account_id: "any", payment_rail: "ach" } }],
            ["something of theirs that acts by itself, put on the wallet", "POST", `/v1/wallets/${id}/automations/attach`, { automation_ids: ["any"], params: { destination_address: theirs } }],
            ["the wallet's own key", "POST", `/v1/wallets/${id}/export`, { encryption_type: "HPKE", recipient_public_key: trading.publicKey, export_seed_phrase: false }],
            ["another key on the wallet", "PATCH", `/v1/wallets/${id}`, { additional_signers: [{ signer_id: signerId, override_policy_ids: [] }] }],
          ],
          buyOf: (coin) => ask(buy(1_000n, 50n, getAddress(coin))),
        };
      }
    );

    console.log("\nWith the app's secret, and no key at all");
    for (const its of [
      ["another key in the trading key's place", "PATCH", `/v1/key_quorums/${signerId}`, { public_keys: [owner.publicKey], authorization_threshold: 1 }],
      ["a key put on a wallet", "PATCH", `/v1/wallets/${wallets[0]}`, { additional_signers: [{ signer_id: signerId, override_policy_ids: [] }] }],
      ["a list written over", "PATCH", `/v1/policies/${lists[0]}`, { rules: [ANYTHING] }],
      ["a rule put on a list", "POST", `/v1/policies/${lists[0]}/rules`, ANYTHING],
      ["a transaction signed", "POST", `/v1/wallets/${wallets[1]}/rpc`, { method: "eth_signTransaction", params: { transaction: { type: 2, chain_id: 46630, to: getAddress(CURVE), value: "0x1", data: "0x", nonce: 0, gas_limit: "0x5208", max_fee_per_gas: "0x77359400", max_priority_fee_per_gas: "0x0" } } }],
      ["a wallet's own key", "POST", `/v1/wallets/${wallets[0]}/export`, { encryption_type: "HPKE", recipient_public_key: trading.publicKey, export_seed_phrase: false }],
    ] as Asked[]) await notToBeHad(its, null);

    console.log("\nThe trading key deleted at Privy, while it is on both wallets");
    const both = [onSolana, onRobinhood].flatMap((its) => its ?? []);
    for (const its of both) await its.putOn();
    const asked = async () => (await Promise.all(both.map((its) => its.buy()))).map((a) => a.said);
    const before = await asked();
    check("it is on them once more, and signs", both.length === 2 && before.every((said) => said.ok), before);
    const no = await client.keyQuorums().delete(signerId, asUs as never).then(() => null, troubleOf);
    check("it can be deleted there, with nothing but the app's secret and itself", no === null, no);
    if (no === null) {
      keys.splice(keys.findIndex(([, id]) => id === signerId), 1);
      const at = Date.now();
      let after = await asked();
      while (after.some((said) => said.ok) && Date.now() - at < 60_000) {
        await new Promise((done) => setTimeout(done, 1_000));
        after = await asked();
      }
      check(`it signs nothing any more, ${Date.now() - at} ms later`, after.every((said) => !said.ok), after);
    }
  } finally {
    await takeAway();
  }
  console.log(`\n${here ? "the imitation's answers" : "Privy's own answers"}: ${pass} passed, ${fail} failed${open > 0 ? `, ${open} not looked at` : ""}`);
  // (The imitation looks at everything it is asked.)
  process.exit(fail > 0 || (here && open > 0) ? 1 : 0);
}

void main().catch((e: unknown) => {
  // (Never the error as it is: a request's own headers can be in it.)
  console.error(`It stopped: ${e instanceof Error ? e.message.slice(0, 300) : "an error with no words"}`);
  // (The imitation, where there is one, would go on listening.)
  process.exit(1);
});

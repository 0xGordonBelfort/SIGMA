// An imitation of Privy's service, for the orders' own checks and proofs. NOT
// Privy: it does what their pages say, as strictly as they can be read, for the
// few calls that an order needs. What only the real service can show is on the list
// for the test network (scripts/spot-orders-privy-check.ts).
//
// It is a real server, on this machine alone (127.0.0.1), so that Sigma's side is
// driven through Privy's OWN kit and no part of that side is replaced:
//   • a signature is checked over the request AS IT ARRIVED: written out again
//     from its method, its address, its headers and its body, the way their pages
//     say, and never taken from whoever sent it
//   • a wallet signs for its owner; or for a key that is on it, and then only what
//     the one list that goes with that key allows, part by part (privyRules.ts)
//   • a list that has an owner is written over on that owner's signature alone
//   • whatever else that key might ask for (a message, a hash, sending, another
//     signer) is answered as they would: no rule allows it, or it is not its to ask
//
// EVERY KEY IN HERE is made as this starts, signs on a chain of this machine's, and
// is gone when it ends. None is written down, and none is printed.

import { createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Keypair, type VersionedTransaction } from "@solana/web3.js";
import nacl from "tweetnacl";
import type { Hex, LocalAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import type { PermitHands } from "../../../src/lib/orders/permit/browser";
import type { PermitChain, PermitWallet } from "../../../src/lib/orders/permit/types";
import { ethereumSubject, listProblem, readSolana, refusedBy, solanaSubjects, type ImitationRule } from "./privyRules";

/** One request, as it came in. */
export interface Call {
  /** "wallet", "list", "new list", "write list", "sign": what it is about. */
  what: string;
  method: string;
  path: string;
  body: Record<string, unknown>;
  /** What was answered. 0: nothing was. */
  status: number;
  /** Its code, where that was a no. */
  code: string | null;
}

/** What is to become of a call. `drop`: nobody hears it. `lose`: it is done, and
 *  nobody hears the answer. `wait`: it is slow. `alter`: the answer is another. */
export type Fate =
  | { do: "drop" }
  | { do: "lose" }
  | { do: "wait"; ms: number }
  | { do: "fail"; status: number; code?: string }
  | { do: "alter"; to: (answer: unknown) => unknown };

/** Somebody with an account, and the page they have open. */
export interface ImitationOwner {
  /** Who speaks for them at the service. */
  ownerId: string;
  /** Their wallets' addresses, as Sigma keeps them. */
  address: Record<PermitChain, string>;
  /** What their browser can do with those wallets (permit/browser.ts). */
  hands: PermitHands;
  /** What they do themselves: a trade by hand, signed with no list in the way. */
  byHand: { solana: Keypair; robinhood: LocalAccount };
}

export interface ImitationOfPrivy {
  url: string;
  appId: string;
  appSecret: string;
  /** Every call so far. */
  calls: Call[];
  /** What befalls the calls to come. Null: nothing. */
  fate: ((call: Call) => Fate | null) | null;
  /** How far its clock is ahead of this machine's. */
  aheadMs: number;
  /** ... and how far ahead of that again the moment is that a list is held against:
   *  its date is over, and the request that asks is a fresh one. */
  listsAheadMs: number;
  /** The dashboard: a new trading key. It is shown this once. */
  newTradingKey(): { signerId: string; key: string };
  /** ... and one deleted there. (It stays on the wallets that have it, and signs
   *  nothing.) */
  deleteKey(signerId: string): void;
  /** `onDevice`: their wallets are kept the old way, and nobody else can sign. */
  signUp(opts?: { onDevice?: boolean }): ImitationOwner;
  /** Which keys are on that wallet, and what a list holds, for whoever checks. */
  keysOn(address: string): { signer_id: string; override_policy_ids: string[] }[];
  /** Whose a wallet (by its address) or a list (by its id) is. */
  ownerOf(its: string): string | null;
  rulesOf(listId: string): ImitationRule[] | null;
  close(): Promise<void>;
}

interface Wallet {
  id: string;
  chain: PermitChain;
  address: string;
  ownerId: string | null;
  signers: { signer_id: string; override_policy_ids: string[] }[];
  /** Signs, whoever asks. Every question comes before it. */
  signs(params: Record<string, unknown>): Promise<string>;
}
interface List {
  id: string;
  name: string;
  chain_type: string;
  owner_id: string | null;
  created_at: number;
  rules: (ImitationRule & { id: string })[];
}

/** A no of the service's. */
class No extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    said: string
  ) {
    super(said);
  }
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
/** A name of theirs: 24 small letters and digits. */
const newId = () => Array.from(randomBytes(24), (b) => LETTERS[b % LETTERS.length]).join("");

/** RFC 8785, for what such a request is made of: the names in order, no spaces. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v === undefined ? null : v)).join()}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const its = value as Record<string, unknown>;
  const names = Object.keys(its).filter((name) => its[name] !== undefined);
  return `{${names.sort().map((name) => `${JSON.stringify(name)}:${canonical(its[name])}`).join()}}`;
}

/** What is signed of a request (their pages: "signature payload"). */
function payload(of: { method: string; url: string; body: Record<string, unknown>; headers: Record<string, string> }): Buffer {
  const { method, url, body, headers } = of;
  return Buffer.from(canonical({ version: 1, method, url, body: Object.keys(body).length === 0 ? "" : body, headers }), "utf8");
}

/** The words of a transaction for Robinhood, as the service takes them. */
const ETHEREUM_WORDS = ["type", "chain_id", "to", "value", "data", "nonce", "gas_limit", "max_fee_per_gas", "max_priority_fee_per_gas"];
const quantity = (v: unknown, what: string): bigint => {
  if ((typeof v === "string" && /^0x[0-9a-f]+$/i.test(v)) || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0)) return BigInt(v);
  throw new No(400, "invalid_data", `${what} is a number, or one in hex`);
};

/** `as`: the address it is known by, which every signature is over. Whoever stands in
 *  for `fetch` then sends here what is meant for that. */
export async function imitatePrivy({ as = null }: { as?: string | null } = {}): Promise<ImitationOfPrivy> {
  const appId = newId();
  const appSecret = randomBytes(32).toString("base64url");
  const wallets = new Map<string, Wallet>();
  const lists = new Map<string, List>();
  /** Whoever can sign a request: Sigma's keys, and each owner. */
  const holders = new Map<string, KeyObject>();
  /** What the dashboard says of Sigma's. (Its keys are written over two lines
   *  there, as on their pages.) */
  const named = new Map<string, string | null>();
  const shownKey = (id: string, key = holders.get(id)!) => ({
    id,
    display_name: named.get(id) ?? null,
    authorization_threshold: 1,
    authorization_keys: [{ public_key: key.export({ format: "der", type: "spki" }).toString("base64").replace(/^.{64}/, "$&\n"), display_name: null }],
    user_ids: null,
    key_quorum_ids: [],
  });
  const asked = new Map<string, { of: string; answer: unknown }>();

  const now = () => Date.now() + it.aheadMs;
  const basic = `Basic ${Buffer.from(`${appId}:${appSecret}`).toString("base64")}`;

  /** Which of these signed this very request. */
  function signedBy(req: IncomingMessage, path: string, body: Record<string, unknown>, may: readonly string[]): string[] {
    const header = (name: string) => (typeof req.headers[name] === "string" ? (req.headers[name] as string) : "");
    const expiry = header("privy-request-expiry");
    if (expiry && !(/^\d+$/.test(expiry) && Number(expiry) > now())) throw new No(400, "request_expired", "The request has expired");
    const signatures = header("privy-authorization-signature").split(",").filter(Boolean);
    if (signatures.length === 0) throw new No(401, "missing_or_empty_authorization_header", "No signature came with it");
    const its = payload({
      method: req.method ?? "",
      url: `${as ?? it.url}${path}`,
      body,
      headers: Object.fromEntries(["privy-app-id", "privy-idempotency-key", "privy-request-expiry"].filter(header).map((name) => [name, header(name)])),
    });
    const by = may.filter((id) => holders.has(id) && signatures.some((s) => verify("sha256", its, { key: holders.get(id)!, dsaEncoding: "der" }, Buffer.from(s, "base64"))));
    if (by.length === 0) throw new No(401, "zero_correct_authorization_signatures", "No valid authorization signatures were provided");
    if (signatures.length > 1) throw new No(400, "incorrect_quantity_of_authorization_signatures", "One signature is what it takes");
    return by;
  }

  const shown = (w: Wallet) => ({
    id: w.id,
    address: w.address,
    chain_type: w.chain === "solana" ? "solana" : "ethereum",
    policy_ids: [],
    owner_id: w.ownerId,
    additional_signers: w.signers.map((s) => ({ signer_id: s.signer_id, override_policy_ids: [...s.override_policy_ids] })),
    created_at: 0,
    exported_at: null,
    imported_at: null,
  });
  const shownList = (l: List) => ({ version: "1.0", ...l, rules: l.rules.map((r) => ({ ...r })) });
  function kept(rules: unknown): List["rules"] {
    const problem = listProblem(rules);
    if (problem) throw new No(400, "invalid_data", problem);
    return (rules as ImitationRule[]).map((r) => ({ id: newId(), name: r.name, method: r.method, conditions: r.conditions, action: r.action }));
  }

  /** What a wallet is asked to sign, and the parts that a list is asked about. */
  function subjects(w: Wallet, method: string, params: Record<string, unknown>) {
    const only = (its: object, words: readonly string[]) => {
      const other = Object.keys(its).filter((k) => !words.includes(k));
      if (other.length > 0) throw new No(400, "invalid_data", `Unrecognized: ${other.join()}`);
    };
    if (w.chain === "solana" && method === "signTransaction") {
      only(params, ["transaction", "encoding"]);
      if (typeof params.transaction !== "string" || params.encoding !== "base64") throw new No(400, "invalid_data", "A transaction, in base64");
      let tx: VersionedTransaction;
      try {
        tx = readSolana(params.transaction);
      } catch {
        throw new No(400, "invalid_data", "That is no transaction");
      }
      return solanaSubjects(tx);
    }
    if (w.chain === "robinhood" && method === "eth_signTransaction") {
      only(params, ["transaction"]);
      const tx = params.transaction as Record<string, unknown>;
      if (typeof tx !== "object" || tx === null) throw new No(400, "invalid_data", "A transaction");
      only(tx, ETHEREUM_WORDS);
      if (tx.type !== 2) throw new No(400, "invalid_data", "A transaction of type 2");
      return [
        ethereumSubject({
          to: String(tx.to),
          value: quantity(tx.value, "value").toString(),
          data: tx.data as Hex,
          chain_id: quantity(tx.chain_id, "chain_id").toString(),
        }),
      ];
    }
    return null;
  }

  async function answer(req: IncomingMessage, call: Call): Promise<unknown> {
    const { method, path, body } = call;
    if (req.headers.authorization !== basic || req.headers["privy-app-id"] !== appId) throw new No(401, null, "Invalid app ID or app secret");
    const [, , kind, id, act, ...more] = path.split("/");
    if (more.length === 0 && kind === "wallets" && method === "POST" && id === "address" && act === undefined) {
      call.what = "wallet";
      // (An address of Robinhood's is theirs with its checksum.)
      const w = [...wallets.values()].find((one) => one.address === body.address);
      if (!w) throw new No(404, null, "Wallet not found");
      return shown(w);
    }
    if (kind === "wallets" && method === "POST" && id === undefined) {
      const { chain_type, owner_id, ...other } = body;
      if (Object.keys(other).length > 0 || !["solana", "ethereum"].includes(String(chain_type)) || !holders.has(String(owner_id))) throw new No(400, "invalid_data", "That is no wallet");
      return shown(newWallet(chain_type === "solana" ? "solana" : "robinhood", String(owner_id)).wallet);
    }
    if (more.length === 0 && kind === "key_quorums" && act === undefined) {
      if (method === "POST" && id === undefined) {
        const { public_keys: keys, authorization_threshold, display_name } = body;
        if (!Array.isArray(keys) || keys.length !== 1 || authorization_threshold !== 1) throw new No(400, "invalid_data", "One key, which is enough");
        const its = newId();
        holders.set(its, createPublicKey({ key: Buffer.from(String(keys[0]), "base64"), format: "der", type: "spki" }));
        named.set(its, String(display_name));
        return shownKey(its);
      }
      call.what = method === "GET" ? "key" : method === "PATCH" ? "other key" : "end key";
      if (!id || !named.has(id)) throw new No(404, null, "Key quorum not found");
      if (method === "GET") return shownKey(id);
      if (method === "PATCH") {
        // (Its own signature is what their page asks for.)
        signedBy(req, path, body, [id]);
        throw new No(400, "invalid_data", "This imitation gives no key another");
      }
      if (method === "DELETE") {
        signedBy(req, path, body, [id]);
        it.deleteKey(id);
        return { success: true };
      }
    }
    if ((more.length === 0 || method === "POST") && kind === "wallets" && id && wallets.has(id)) {
      const w = wallets.get(id)!;
      if (method === "GET" && act === undefined) return shown(w);
      if (method === "PATCH" && act === undefined) {
        signedBy(req, path, body, w.ownerId ? [w.ownerId] : []);
        const { additional_signers: its, ...other } = body as { additional_signers?: Wallet["signers"] };
        if (Object.keys(other).length > 0 || !Array.isArray(its) || !its.every((s) => holders.has(s.signer_id) && (s.override_policy_ids ?? []).length <= 1 && (s.override_policy_ids ?? []).every((l) => lists.has(l)))) {
          throw new No(400, "invalid_data", "Its other signers, with one list each, and nothing else");
        }
        w.signers = its.map((s) => ({ signer_id: s.signer_id, override_policy_ids: [...(s.override_policy_ids ?? [])] }));
        return shown(w);
      }
      if (method === "POST" && act === "archive" && more.length === 0) {
        // (The app's secret is enough for that. Nobody can use the wallet from then on.)
        call.what = act;
        wallets.delete(id);
        return shown(w);
      }
      if (method === "POST" && act !== undefined) {
        call.what = act === "rpc" ? "sign" : act;
        const [by] = signedBy(req, path, body, [...(w.ownerId ? [w.ownerId] : []), ...w.signers.map((s) => s.signer_id)]);
        if (by !== w.ownerId) {
          if (act !== "rpc" && act !== "raw_sign") throw new No(401, "zero_correct_authorization_signatures", "That is its owner's to ask");
          const [list] = w.signers.find((s) => s.signer_id === by)!.override_policy_ids;
          const its = act === "rpc" ? subjects(w, String(body.method), (body.params ?? {}) as Record<string, unknown>) : null;
          // (⚠️ A key with NO list may do whatever its owner may. That is how they have it.)
          if (list !== undefined) {
            if (!lists.has(list)) throw new No(400, "policy_violation", "RPC request denied due to policy violation");
            const no = its === null ? "no rule is about this at all" : refusedBy(lists.get(list)!.rules, String(body.method), its, Math.floor((now() + it.listsAheadMs) / 1000));
            if (no !== null) throw new No(400, "policy_violation", `RPC request denied due to policy violation: ${no}`);
          } else if (its === null) throw new No(400, "invalid_data", "This imitation signs transactions, and nothing else");
        } else if (subjects(w, String(body.method), (body.params ?? {}) as Record<string, unknown>) === null) {
          throw new No(400, "invalid_data", "This imitation signs transactions, and nothing else");
        }
        const signed_transaction = await w.signs(body.params as Record<string, unknown>);
        return { method: body.method, data: { signed_transaction, encoding: w.chain === "solana" ? "base64" : "rlp" } };
      }
    }
    if (more.length === 0 && kind === "policies" && id && act === "rules" && method === "POST") {
      const of = lists.get(id);
      if (!of) throw new No(404, null, "Policy not found");
      signedBy(req, path, body, of.owner_id ? [of.owner_id] : []);
      of.rules.push(...kept([body]));
      return of.rules[of.rules.length - 1];
    }
    if (more.length === 0 && kind === "policies" && act === undefined) {
      if (method === "POST" && id === undefined) {
        call.what = "new list";
        const { version, name, chain_type, owner_id, rules, ...other } = body;
        if (Object.keys(other).length > 0 || version !== "1.0" || typeof name !== "string" || !["solana", "ethereum"].includes(String(chain_type))) {
          throw new No(400, "invalid_data", "That is no list");
        }
        if (typeof owner_id !== "string" || !holders.has(owner_id)) throw new No(400, "invalid_data", "There is no such owner");
        const key = req.headers["privy-idempotency-key"];
        const of = canonical(body);
        const before = typeof key === "string" ? asked.get(key) : undefined;
        if (before && before.of !== of) throw new No(400, "invalid_data", "That key was used for another request");
        if (before) return before.answer;
        const list: List = { id: newId(), name, chain_type: String(chain_type), owner_id, created_at: now(), rules: kept(rules) };
        lists.set(list.id, list);
        const made = shownList(list);
        if (typeof key === "string") asked.set(key, { of, answer: made });
        return made;
      }
      const list = id === undefined ? undefined : lists.get(id);
      if (!list) throw new No(404, null, "Policy not found");
      if (method === "GET") {
        call.what = "list";
        return shownList(list);
      }
      if (method === "PATCH") {
        call.what = "write list";
        signedBy(req, path, body, list.owner_id ? [list.owner_id] : []);
        if (Object.keys(body).join() !== "rules") throw new No(400, "invalid_data", "Its rules, and nothing else");
        list.rules = kept(body.rules);
        return shownList(list);
      }
      if (method === "DELETE") {
        signedBy(req, path, body, list.owner_id ? [list.owner_id] : []);
        lists.delete(list.id);
        return { success: true };
      }
    }
    throw new No(404, null, "Not found");
  }

  async function serve(req: IncomingMessage, res: ServerResponse) {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    const path = (req.url ?? "").split("?")[0];
    const call: Call = { what: "other", method: req.method ?? "", path, body: {}, status: 0, code: null };
    it.calls.push(call);
    let said: { status: number; body: unknown };
    try {
      const text = Buffer.concat(parts).toString("utf8");
      call.body = text === "" ? {} : (JSON.parse(text) as Record<string, unknown>);
      call.what = nameOf(call);
      const fate = it.fate?.(call) ?? null;
      if (fate?.do === "drop") return void req.socket.destroy();
      if (fate?.do === "wait") await new Promise((done) => setTimeout(done, fate.ms));
      if (fate?.do === "fail") throw new No(fate.status, fate.code ?? null, "As it was to be");
      const is = await answer(req, call);
      said = { status: 200, body: fate?.do === "alter" ? fate.to(is) : is };
      if (fate?.do === "lose") return void req.socket.destroy();
    } catch (e) {
      const no = e instanceof No ? e : new No(500, null, "This imitation failed");
      if (!(e instanceof No)) console.error("the imitation of Privy failed:", e);
      call.code = no.code;
      said = { status: no.status, body: { error: no.message, ...(no.code ? { code: no.code } : {}) } };
    }
    call.status = said.status;
    res.writeHead(said.status, { "content-type": "application/json" }).end(JSON.stringify(said.body));
  }

  /** What a call is about, before anything is made of it. */
  function nameOf({ method, path }: Call): string {
    const [, , kind, id, act] = path.split("/");
    if (kind === "wallets") return id === "address" ? "wallet" : act === "rpc" ? "sign" : (act ?? "wallet itself");
    if (kind === "policies") return { POST: "new list", PATCH: "write list", DELETE: "end list" }[method] ?? "list";
    if (kind === "key_quorums" && method === "GET") return "key";
    return "other";
  }

  const server = createServer((req, res) => void serve(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));

  function newHolder(): { id: string; key: KeyObject; shownOnce: string } {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const id = newId();
    holders.set(id, createPublicKey(publicKey.export({ type: "spki", format: "pem" })));
    return { id, key: privateKey, shownOnce: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64") };
  }

  function newWallet(chain: PermitChain, ownerId: string | null) {
    const [solana, robinhood] = [Keypair.generate(), privateKeyToAccount(generatePrivateKey())];
    const signs: Record<PermitChain, Wallet["signs"]> = {
      async solana(params) {
        const tx = readSolana(String(params.transaction));
        const place = tx.message.staticAccountKeys.findIndex((k) => k.equals(solana.publicKey));
        if (place < 0 || place >= tx.message.header.numRequiredSignatures) throw new No(400, "invalid_data", "It is not this wallet's to sign");
        tx.signatures[place] = nacl.sign.detached(tx.message.serialize(), solana.secretKey);
        return Buffer.from(tx.serialize()).toString("base64");
      },
      robinhood(params) {
        const tx = params.transaction as Record<string, unknown>;
        return robinhood.signTransaction({
          type: "eip1559",
          chainId: Number(quantity(tx.chain_id, "chain_id")),
          to: tx.to as Hex,
          value: quantity(tx.value, "value"),
          data: tx.data as Hex,
          nonce: Number(quantity(tx.nonce, "nonce")),
          gas: quantity(tx.gas_limit, "gas_limit"),
          maxFeePerGas: quantity(tx.max_fee_per_gas, "max_fee_per_gas"),
          maxPriorityFeePerGas: quantity(tx.max_priority_fee_per_gas, "max_priority_fee_per_gas"),
        });
      },
    };
    const address = chain === "solana" ? solana.publicKey.toBase58() : robinhood.address;
    const wallet: Wallet = { id: newId(), chain, address, ownerId, signers: [], signs: signs[chain] };
    wallets.set(wallet.id, wallet);
    return { wallet, solana, robinhood };
  }

  const it: ImitationOfPrivy = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    appId,
    appSecret,
    calls: [],
    fate: null,
    aheadMs: 0,
    listsAheadMs: 0,

    newTradingKey() {
      const { id, shownOnce } = newHolder();
      named.set(id, "Orders");
      return { signerId: id, key: `wallet-auth:${shownOnce}` };
    },
    deleteKey(signerId) {
      holders.delete(signerId);
      named.delete(signerId);
    },

    signUp({ onDevice = false } = {}) {
      const owner = newHolder();
      const [one, two] = (["solana", "robinhood"] as const).map((chain) => newWallet(chain, onDevice ? null : owner.id));
      const mine = { solana: one.wallet, robinhood: two.wallet };
      const own = (wallet: PermitWallet): Wallet => {
        const w = mine[wallet.chain];
        if (w.address.toLowerCase() !== wallet.address.toLowerCase()) throw new Error("that is not a wallet of theirs");
        return w;
      };
      return {
        ownerId: owner.id,
        address: { solana: mine.solana.address, robinhood: mine.robinhood.address.toLowerCase() },
        byHand: { solana: one.solana, robinhood: two.robinhood },
        hands: {
          // As the kit does it: beside whatever is there already.
          async putKeyOn(wallet, signerId, listId) {
            const w = own(wallet);
            if (onDevice) throw new Error("Specifying signers is only supported for TEE execution");
            if (!holders.has(signerId) || !lists.has(listId)) throw new Error("there is no such key, or no such list");
            w.signers.push({ signer_id: signerId, override_policy_ids: [listId] });
          },
          async takeKeysOff(wallet) {
            own(wallet).signers = [];
          },
          async signList(wallet, listId, grants, expiresAt) {
            own(wallet);
            const [{ listRequest }, { placesOn }] = await Promise.all([
              import("../../../src/lib/orders/permit/request"),
              import("../../../src/lib/orders/permit/places"),
            ]);
            const places = placesOn(wallet.chain);
            if (!places) throw new Error("there is no market on this network");
            const { method, url, body, headers } = listRequest({ appId, wallet, places, listId, grants, expiresAt, at: as ?? it.url });
            const its = payload({ method, url, body: body as unknown as Record<string, unknown>, headers });
            return sign("sha256", its, { key: owner.key, dsaEncoding: "der" }).toString("base64");
          },
        },
      };
    },

    keysOn: (address) => [...wallets.values()].find((w) => w.address.toLowerCase() === address.toLowerCase())?.signers ?? [],
    ownerOf: (its) => lists.get(its)?.owner_id ?? [...wallets.values()].find((w) => w.address.toLowerCase() === its.toLowerCase())?.ownerId ?? null,
    rulesOf: (listId) => lists.get(listId)?.rules ?? null,
    close: () =>
      new Promise((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
  return it;
}

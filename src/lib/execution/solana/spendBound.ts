// NOTE: deliberately NOT `import "server-only"` — reached from the plain Node
// sidecars in scripts/ through the router.

// What would these bytes do to the user's wallet?
//
// ══════════════════════════════════════════════════════════════════════════
//  THE LAST CHECK BEFORE A TRANSACTION SOMEBODY ELSE WROTE IS SIGNED
// ══════════════════════════════════════════════════════════════════════════
// Relay and Jupiter write the instructions; the user signs them and the ledger
// books what the order said. So the finished message is run against the chain
// as it stands, unsigned, and everything of the user's that it names is read
// before and after. It is refused unless
//   • the sold coin's account falls by no more than the order spends;
//   • the bought coin's account, the recipient's own, rises by at least the
//     order's floor ("nothing left that should not" says nothing about whether
//     the coin arrived);
//   • where Sigma's fee is part of it (feeLeg.ts), exactly that much more may
//     leave their dollars, or that much less arrive there;
//   • no other token account of theirs falls or is closed;
//   • none of their accounts, the wallet itself included, ends in anybody
//     else's hands: a CPI Approve, SetAuthority or Assign moves nothing now and
//     drains everything later;
//   • their SOL falls by no more than a small fixed ceiling, which has to cover
//     the network's fees and every account the route opens. When somebody else
//     pays for both (jupiterPaid.ts), it may not fall at all.
// A run that fails is refused too: those bytes would fail on chain as well.
//
// ── SOL IS ONE POT ──
// Swaps wrap SOL on the way in and unwrap it on the way out, and closing the
// wrapped account hands whatever it held back to the wallet. So the wallet's
// lamports and the lamports in the user's own wrapped-SOL accounts are counted
// together. Counted apart, everybody who already holds wrapped SOL would be
// refused. As one side of an order, the wrapped mint stands for the pot.

import {
  type AccountInfo,
  type AddressLookupTableAccount,
  type Connection,
  PublicKey,
  SystemProgram,
  type VersionedTransaction,
} from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  InsufficientSellBalanceError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
} from "@/lib/execution/types";
import { JUPITER_V6_PROGRAM } from "@/lib/execution/solana/jupiterRouteV2";
import { accountFor, readMints } from "@/lib/execution/solana/mints";
import { WSOL_MINT } from "@/lib/execution/solana/venues";
import { assetFor } from "@/lib/ledger/assets";

/** The most SOL a swap may cost beyond what it sells: network and priority fees
 *  plus rent for every token account the route opens. MEASURED 2026-11-24 on
 *  same-chain swaps: the stock's own Token-2022 account is 179 bytes (1,559,560
 *  lamports); 13 of 65 stocks route through wSOL (a 165-byte account, 2,039,280)
 *  and four route through ANOTHER stock (BRKX via GLDx, MU via SKHY, …), whose
 *  accounts the route opens and never closes. Three new accounts plus fees is
 *  ≈0.0052 SOL, so the cap is 0.01 SOL: room for any route seen, and still a
 *  hard ceiling on what a bad one could take. (Rent has more than halved since:
 *  754,475 lamports for 165 bytes on 2026-12-29.) */
const MAX_WALLET_LAMPORTS_SPENT = 10_000_000n;

const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const LAMPORTS_PER_SIGNATURE = 5_000n;

export type SpendOrder = {
  /** The wallet whose order it is, and which signs. It pays the network too. */
  owner: string;
  /** Unless this one does. */
  paidBy?: string;
  /** What leaves it, at most. */
  sell: { token: string; raw: bigint };
  /** A swap: what has to be there afterwards, at least. Null for a bridge
   *  deposit, whose other half happens on another chain. */
  buy: { token: string; raw: bigint; recipient: string } | null;
  /** Sigma's fee in these same bytes, raw USDC: on top of what a purchase spends,
   *  out of what a sale brings. */
  fee?: bigint;
};

/** The order would not go through on chain. */
export class RouteWouldFailError extends UnsafeRouteError {
  constructor(
    /**
     * What stands in its way, as far as somebody can do something about it.
     *   "sol"    the wallet cannot pay the network, or for an account the route
     *            opens;
     *   "price"  the swap brings less than the order's floor by now;
     *   "other"  neither, and nobody is told that it was one of them: a frozen
     *            account or a paused coin fails every time, however often a
     *            "moved price" is tried again.
     */
    readonly why: "sol" | "price" | "other",
    what: string
  ) {
    super(what);
    this.name = "RouteWouldFailError";
  }
}

/** Jupiter's own "Slippage tolerance exceeded". */
const TOO_LITTLE_OUT = 6001;

/**
 * Why a run failed, from what the chain said of it.
 *
 * The last lines of a log only name the programs that gave up, from the inside
 * out. The reason stands above them: "Transfer: insufficient lamports 459475,
 * need 790525", then the system program failing, then whoever had called it with
 * the same bare 0x1 (measured 2026-12-29). A venue's own error comes out under
 * the same number as one of Jupiter's too, so the first to fail is looked at.
 */
function whyItFailed(
  err: unknown,
  logs: readonly string[],
  tx: VersionedTransaction,
  /** Their SOL is what runs out. */
  ownerPays: boolean
): RouteWouldFailError {
  const said = JSON.stringify(err) ?? "no reason";
  const short = logs.find((l) => /insufficient lamports/i.test(l));
  const first = logs.find((l) => / failed: /.test(l));
  const own = /^\{"InstructionError":\[(\d+),\{"Custom":(\d+)\}\]\}$/.exec(said);
  const by = own
    ? tx.message.staticAccountKeys[tx.message.compiledInstructions[Number(own[1])]?.programIdIndex]?.toBase58()
    : null;

  let why: RouteWouldFailError["why"] = "other";
  if (short || /InsufficientFundsForFee|"InsufficientFundsForRent":\{"account_index":0\}|AccountNotFound/.test(said)) {
    why = ownerPays ? "sol" : "other";
  } else if (
    Number(own?.[2]) === TOO_LITTLE_OUT &&
    by === JUPITER_V6_PROGRAM &&
    (!first || first.startsWith(`Program ${JUPITER_V6_PROGRAM} `))
  ) {
    why = "price";
  }
  const line = short ?? first;
  return new RouteWouldFailError(
    why,
    `transaction failed simulation: ${said}${line ? ` (${line.slice(0, 160)})` : ""}`
  );
}

/** Token account layout (the first 165 bytes are the same under Token-2022):
 *  mint 0..32 · owner 32..64 · amount 64..72 · delegate COption 72..108 ·
 *  state 108 · is_native COption 109..121 · delegated_amount 121..129 ·
 *  close_authority COption 129..165. These are the fields a CPI Approve,
 *  SetAuthority or Close would change without moving a single token. */
const AUTHORITY_SPANS: ReadonlyArray<[number, number, string]> = [
  [32, 64, "owner"],
  [72, 108, "delegate"],
  [121, 129, "delegated amount"],
  [129, 165, "close authority"],
];
const NOBODY = Buffer.alloc(165);

type Seen = { program: string; lamports: bigint; data: Buffer };

function tokenAccount(a: Seen | null) {
  if (!a || a.data.length < 165) return null;
  if (a.program !== TOKEN_PROGRAM_ID.toBase58() && a.program !== TOKEN_2022_PROGRAM_ID.toBase58()) {
    return null;
  }
  return {
    mint: new PublicKey(a.data.subarray(0, 32)).toBase58(),
    owner: new PublicKey(a.data.subarray(32, 64)).toBase58(),
    amount: a.data.readBigUInt64LE(64),
    data: a.data,
  };
}

/** Who may move or close it, when that is no longer who it was. A new account
 *  starts with nobody but its owner. */
function changedHands(before: Buffer | null, after: Buffer): string | null {
  for (const [from, to, name] of AUTHORITY_SPANS) {
    if (!before && name === "owner") continue;
    if (!(before ?? NOBODY).subarray(from, to).equals(after.subarray(from, to))) return name;
  }
  return null;
}

/** What the network takes for these bytes: signatures, and the priority fee
 *  they ask for. */
function networkFee(tx: VersionedTransaction): bigint {
  const { staticAccountKeys, compiledInstructions, header } = tx.message;
  let limit: bigint | null = null;
  let price = 0n;
  let others = 0n;
  for (const ix of compiledInstructions) {
    if (staticAccountKeys[ix.programIdIndex]?.toBase58() !== COMPUTE_BUDGET_PROGRAM) {
      others += 1n;
      continue;
    }
    const d = Buffer.from(ix.data);
    if (d[0] === 2 && d.length >= 5) limit = BigInt(d.readUInt32LE(1));
    if (d[0] === 3 && d.length >= 9) price = d.readBigUInt64LE(1);
  }
  const most = 1_400_000n;
  const units = limit ?? others * 200_000n;
  return (
    LAMPORTS_PER_SIGNATURE * BigInt(header.numRequiredSignatures) +
    (price * (units < most ? units : most) + 999_999n) / 1_000_000n
  );
}

/** The accounts, and the slot they were read at. */
async function readMany(
  connection: Connection,
  keys: PublicKey[]
): Promise<{ seen: Array<Seen | null>; slot: number }> {
  const out: Array<AccountInfo<Buffer> | null> = [];
  let slot = 0;
  for (let i = 0; i < keys.length; i += 100) {
    const { context, value } = await connection.getMultipleAccountsInfoAndContext(
      keys.slice(i, i + 100),
      "confirmed"
    );
    slot = Math.max(slot, context.slot);
    out.push(...value);
  }
  return {
    slot,
    seen: out.map((a) =>
      a ? { program: a.owner.toBase58(), lamports: BigInt(a.lamports), data: a.data } : null
    ),
  };
}

const CATCH_UP_TRIES = 6;
const CATCH_UP_MS = 300;

/**
 * One address, many nodes, and the next question may reach one that is a moment
 * behind the last. Run there, an order meets a wallet whose dollars have not
 * arrived yet, or that has not made its last purchase. So a node is told which
 * slot it has to have seen, and one that has not is given the time to.
 */
async function onceCaughtUp<T>(question: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await question();
    } catch (e) {
      const behind = /minimum context slot/i.test(e instanceof Error ? e.message : String(e));
      if (!behind || tries >= CATCH_UP_TRIES) throw e;
      await new Promise((r) => setTimeout(r, CATCH_UP_MS));
    }
  }
}

/**
 * Refuse a built transaction that takes, or hands control of, anything of the
 * user's beyond what the order spends, or that does not bring what it buys.
 *
 * Answers with the compute units the run took.
 */
export async function assertSpendBounded(
  connection: Connection,
  tx: VersionedTransaction,
  order: SpendOrder,
  /** The tables the message was compiled with, so every account resolves. */
  lookupTables: AddressLookupTableAccount[]
): Promise<{ unitsConsumed: number | null }> {
  // A failed read is transient and reported as such (503 upstream), never as an
  // unsafe route.
  const ask = async <T>(what: string, question: Promise<T>): Promise<T> => {
    try {
      return await question;
    } catch (e) {
      throw new RoutePreflightUnavailableError(`${what}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const owner = new PublicKey(order.owner);
  const sellsSol = order.sell.token === WSOL_MINT;
  const buysSol = order.buy?.token === WSOL_MINT;
  const dollars = assetFor("solana").address;
  const fee = order.fee ?? 0n;
  const mostOut = order.sell.raw + (order.sell.token === dollars ? fee : 0n);
  const leastIn = order.buy ? order.buy.raw - (order.buy.token === dollars ? fee : 0n) : 0n;
  if (buysSol && order.buy!.recipient !== order.owner) {
    throw new UnsafeRouteError("SOL can only be bought into the wallet that pays");
  }

  const [sold, bought] = await ask(
    "could not read the coins",
    readMints(connection, [order.sell.token, order.buy?.token ?? order.sell.token])
  );
  if (!sold) throw new UnsafeRouteError("the sold coin is not on chain");
  if (!bought) throw new UnsafeRouteError("the bought coin is not on chain");
  const source = accountFor(sold, owner);
  const destination = order.buy ? accountFor(bought, new PublicKey(order.buy.recipient)) : null;

  // ── EVERYTHING THE BYTES CAN WRITE TO ──
  const names = new Map<string, PublicKey>();
  for (const k of [owner, source, ...(destination ? [destination] : [])]) names.set(k.toBase58(), k);
  try {
    const all = tx.message.getAccountKeys({ addressLookupTableAccounts: lookupTables });
    for (let i = 0; i < all.length; i++) {
      const k = tx.message.isAccountWritable(i) ? all.get(i) : undefined;
      if (k) names.set(k.toBase58(), k);
    }
  } catch (e) {
    // It does not resolve against its own tables, so it would not land either.
    throw new UnsafeRouteError(
      `could not resolve the accounts it touches (${e instanceof Error ? e.message : String(e)})`
    );
  }

  const keys = [...names.values()];
  const { seen, slot } = await ask(
    "could not read the accounts the route touches",
    readMany(connection, keys)
  );
  const before = new Map(keys.map((k, i) => [k.toBase58(), seen[i]]));

  const wallet = before.get(order.owner) ?? null;
  const has = sellsSol
    ? (wallet?.lamports ?? 0n)
    : (tokenAccount(before.get(source.toBase58()) ?? null)?.amount ?? 0n);
  if (has < mostOut) throw new InsufficientSellBalanceError(has, mostOut);

  // Theirs already, or opened by these bytes. The rest is the venues' business.
  const watched = keys
    .map((k) => k.toBase58())
    .filter((k) => {
      const a = before.get(k) ?? null;
      return (
        k === order.owner ||
        k === source.toBase58() ||
        k === destination?.toBase58() ||
        a === null ||
        tokenAccount(a)?.owner === order.owner
      );
    });

  const sim = await ask(
    "could not simulate the transaction",
    onceCaughtUp(() =>
      connection.simulateTransaction(tx, {
        sigVerify: false,
        replaceRecentBlockhash: true,
        commitment: "confirmed",
        minContextSlot: slot,
        accounts: { encoding: "base64", addresses: watched },
      })
    )
  );
  if (sim.value.err) throw whyItFailed(sim.value.err, sim.value.logs ?? [], tx, !order.paidBy);
  const answered = sim.value.accounts;
  if (!answered || answered.length !== watched.length) {
    throw new UnsafeRouteError("the simulation did not say what became of the user's accounts");
  }
  const after = new Map<string, Seen | null>(
    answered.map((a, i) => [
      watched[i],
      a && Array.isArray(a.data)
        ? { program: a.owner, lamports: BigInt(a.lamports), data: Buffer.from(a.data[0] ?? "", "base64") }
        : null,
    ])
  );

  // ── THE WALLET ──
  // One with nothing in it is still reported, as holding nothing (measured
  // 2026-12-29), and an unanswered question is not one to sign past.
  const walletAfter = after.get(order.owner);
  if (!walletAfter) throw new UnsafeRouteError("the simulation did not report the wallet's SOL");
  if (walletAfter.program !== SystemProgram.programId.toBase58() || walletAfter.data.length > 0) {
    throw new UnsafeRouteError("it would hand the wallet itself to a program");
  }

  let solBefore = wallet?.lamports ?? 0n;
  let solAfter = walletAfter.lamports;
  let setAside = 0n;

  for (const k of watched) {
    if (k === order.owner) continue;
    const pre = tokenAccount(before.get(k) ?? null);
    const postRaw = after.get(k) ?? null;
    const post = tokenAccount(postRaw);
    const isSource = !sellsSol && k === source.toBase58();
    const isDestination = !buysSol && k === destination?.toBase58();
    const theirs = pre?.owner === order.owner;

    if (theirs && pre.mint === WSOL_MINT) solBefore += before.get(k)!.lamports;
    if (!theirs && !isDestination && post?.owner !== order.owner) continue; // a venue's new account

    if (post && post.owner === order.owner && post.mint === WSOL_MINT) {
      solAfter += postRaw!.lamports;
    } else if (!before.get(k) && post?.owner === order.owner) {
      setAside += postRaw!.lamports;
    }
    if (!post) {
      // The wrapped account may be closed: its lamports went to the pot, or the
      // pot has fallen by them.
      if (theirs && pre.mint === WSOL_MINT) continue;
      if (isDestination) throw new UnsafeRouteError("the bought coin has no account to land in");
      throw new UnsafeRouteError(`it would close the user's token account ${k}`);
    }
    if (pre && post.mint !== pre.mint) {
      throw new UnsafeRouteError(`it would turn the token account ${k} into another coin's`);
    }
    const hands = changedHands(pre?.data ?? null, post.data);
    if (hands) throw new UnsafeRouteError(`it would change the ${hands} of token account ${k}`);

    if (isDestination) {
      if (post.owner !== order.buy!.recipient || post.mint !== order.buy!.token) {
        throw new UnsafeRouteError("the bought coin's account is not the user's");
      }
      const received = post.amount - (pre?.amount ?? 0n);
      if (received < leastIn) {
        throw new UnsafeRouteError(
          `it delivers ${received} of the bought coin, below the order's floor of ${leastIn}`
        );
      }
      continue;
    }
    if (post.mint === WSOL_MINT) continue; // counted in the pot
    const spent = (pre?.amount ?? 0n) - post.amount;
    if (spent > (isSource ? mostOut : 0n)) {
      throw new UnsafeRouteError(
        isSource
          ? `it spends ${spent} of the sold coin, more than the order's ${mostOut}`
          : `it takes ${spent} from token account ${k}, which the order never spends`
      );
    }
  }

  // ── THE POT ──
  const solSpent = solBefore - solAfter;
  const mayCost = (order.paidBy ? 0n : MAX_WALLET_LAMPORTS_SPENT) + (sellsSol ? order.sell.raw : 0n);
  if (solSpent > mayCost) {
    throw new UnsafeRouteError(
      `it would take ${solSpent} lamports from the user, more than ` +
        `${sellsSol ? "the order plus " : ""}fees and new token accounts (${mayCost})`
    );
  }
  if (buysSol) {
    // More SOL comes in than goes out, so the ceiling above says nothing here:
    // half of what was bought could go to the network and still look like a gain.
    const costs = order.paidBy ? 0n : networkFee(tx) + setAside;
    if (costs > MAX_WALLET_LAMPORTS_SPENT) {
      throw new UnsafeRouteError(
        `it would pay ${costs} lamports in fees and new accounts, more than ${MAX_WALLET_LAMPORTS_SPENT}`
      );
    }
    // More in the pot, and more in the wallet itself: left wrapped, it would pay
    // for nothing there.
    for (const received of [costs - solSpent, costs + walletAfter.lamports - (wallet?.lamports ?? 0n)]) {
      if (received >= order.buy!.raw) continue;
      throw new UnsafeRouteError(
        `it delivers ${received} lamports, below the order's floor of ${order.buy!.raw}`
      );
    }
  }

  return { unitsConsumed: sim.value.unitsConsumed ?? null };
}

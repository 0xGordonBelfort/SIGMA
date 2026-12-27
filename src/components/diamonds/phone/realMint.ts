// Minting, and staying with it until it is known: minted, or not. A signed mint whose
// answer was lost is asked about with the same bytes, or the same transaction, and that
// never pays a second time.
//
// On Robinhood and Ethereum any number of pieces is one transaction. On Solana it is one
// piece each: the server takes one in a transaction, and three is all that fits in one.

import { whyNot } from "@/components/pools/phone/engine";
import { EvmNftError, type MintResult } from "@/lib/evm/nft/useEvmNftCollection";
import { NftPathError, buyMint, resumeBuy } from "@/lib/solana/nftCoreClient";

const AGAIN_MS = 4_000;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const codeOf = (e: unknown) => (e as { code?: string } | null)?.code ?? "";

/** Answers that settle nothing: the server could not tell, or was not reached. */
const OPEN = new Set(["MINT_PENDING", "SERVER", "TX_NOT_FOUND"]);
/** What the server says before it has sent anything, or while it can't look. */
const BUSY = new Set(["RPC_NOT_CONFIGURED", "QUOTE_UNAVAILABLE", "PUBLIC_MINT_UNAVAILABLE", "TREASURY_NOT_CONFIGURED", "RATE_LIMITED"]);
const isOpen = (e: unknown, asked: boolean) => !(e instanceof NftPathError) || OPEN.has(e.code) || (asked && BUSY.has(e.code));

/** What became of the mint this browser signed. Null when it has signed none. */
async function settled(id: string, asked: boolean) {
  for (;;) {
    try {
      return await resumeBuy(id);
    } catch (e) {
      if (!isOpen(e, asked)) throw e;
      asked = true;
    }
    await sleep(AGAIN_MS);
  }
}

/** The number of the piece. */
export async function mintOnSolana(id: string, name: string): Promise<number> {
  // One signed earlier and never heard of comes first: it may be the one they want.
  const before = await settled(id, false).catch(() => null);
  if (before) return before.itemIndex + 1;
  try {
    return (await buyMint({ collectionId: id, name })).itemIndex + 1;
  } catch (e) {
    if (!isOpen(e, false)) throw e;
    const after = await settled(id, true);
    if (!after) throw e; // It was never signed.
    return after.itemIndex + 1;
  }
}

type EvmMint = { collectionId: string; chainId: number; contract: `0x${string}`; quantity: number };

/** The same on Robinhood and Ethereum: how many are theirs, and the number of the first.
 *  Null when that is not written down yet. */
export async function mintOnEvm(mint: (what: EvmMint) => Promise<MintResult>, what: EvmMint): Promise<{ count: number; n: number | null }> {
  // Where the engine keeps a transaction it has sent, until it has failed or is recorded.
  const sent = () => JSON.parse(window.localStorage.getItem(`sigma:evm-nft:pending-mint:${what.collectionId}`) ?? "null") as { quantity?: number } | null;
  for (let unwritten = 0; ; ) {
    try {
      const { count, tokenId } = await mint(what);
      return { count, n: Number(tokenId) };
    } catch (e) {
      const waits = sent();
      if (!waits) throw e;
      // Anything but "not confirmed yet" comes after the network has confirmed it.
      if (codeOf(e) !== "TX_PENDING" && ++unwritten >= 10) return { count: waits.quantity ?? 1, n: null };
    }
    await sleep(AGAIN_MS);
  }
}

const WHY: Record<string, string> = {
  SOLD_OUT: "They're all minted.",
  NOT_LIVE: "The mint isn't open right now.",
  PUBLIC_MINT_OFF: "The mint isn't open right now.",
  MINT_ENDED: "The mint has ended.",
  INDEX_STALE: "Somebody got that piece first. Try again for the next one.",
  PRICE_MOVED: "The price just moved. Try again.",
  NO_WALLET: "Your Sigma wallet isn't ready yet.",
  NO_EVM_WALLET: "Your Sigma wallet isn't ready yet.",
  NOT_SIGMA_COLLECTION: "Its contract isn't the one Sigma has on file.",
};

/** On Robinhood and Ethereum an Approve screen that was closed has no name of its own. */
export const whyNotMinted = (e: unknown): string =>
  e instanceof EvmNftError && e.code === "SEND_FAILED" ? "Your wallet didn't send it." : (WHY[codeOf(e)] ?? whyNot(e));

const SHUT: Record<string, string> = { SOLD_OUT: "Sold out", NOT_LIVE: "The mint isn't open", PUBLIC_MINT_OFF: "The mint isn't open", MINT_ENDED: "The mint has ended" };

/** Not about the collection: worth asking again. */
const PASSING = new Set([...OPEN, "QUOTE_UNAVAILABLE", "RATE_LIMITED", "UNAUTHORIZED"]);

/** Why there is no price to mint at, for the slide to say. Null when it is worth asking
 *  again. */
export const whyShut = (e: unknown): string | null => (e instanceof NftPathError && !PASSING.has(e.code) ? (SHUT[e.code] ?? "Can\u2019t be minted right now") : null);

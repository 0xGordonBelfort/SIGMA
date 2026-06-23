// Read the live marketplace from on-chain Listing PDAs. A listing is created by
// `list_diamond` and holds the REAL { asset_id, seller, price } — so the grid
// should be driven by these, not by every owned cNFT. Isomorphic: takes a web3
// Connection, so it works both server-side (the grid) and client-side
// (My Listings). Standalone — imports nothing from Fable 5.
import { Connection, PublicKey } from "@solana/web3.js";
import { DIAMONDS_SETTLEMENT_PROGRAM_ID, deriveListing } from "./settlement";

// Anchor Listing account = 8 (discriminator) + asset_id(32) + seller(32) +
// price_lamports(8) + created_at(8) + bump(1) = 89 bytes. Field offsets below.
const LISTING_SIZE = 89;
const OFF_ASSET = 8;
const OFF_SELLER = 40;
const OFF_PRICE = 72;
const OFF_CREATED = 80;

export interface OnchainListing {
  listingPda: PublicKey;
  assetId: PublicKey;
  seller: PublicKey;
  priceLamports: bigint;
  createdAt: number;
}

function decode(pubkey: PublicKey, data: Buffer): OnchainListing {
  return {
    listingPda: pubkey,
    assetId: new PublicKey(data.subarray(OFF_ASSET, OFF_ASSET + 32)),
    seller: new PublicKey(data.subarray(OFF_SELLER, OFF_SELLER + 32)),
    priceLamports: data.readBigUInt64LE(OFF_PRICE),
    createdAt: Number(data.readBigInt64LE(OFF_CREATED)),
  };
}

/** All open listings on the marketplace. */
export async function fetchAllListings(connection: Connection): Promise<OnchainListing[]> {
  const accs = await connection.getProgramAccounts(DIAMONDS_SETTLEMENT_PROGRAM_ID, {
    filters: [{ dataSize: LISTING_SIZE }],
  });
  return accs.map((a) => decode(a.pubkey, a.account.data as Buffer));
}

/** The open listing for one asset, or null if it isn't currently listed. */
export async function fetchListing(
  connection: Connection,
  assetId: PublicKey
): Promise<OnchainListing | null> {
  const [pda] = deriveListing(assetId);
  const acc = await connection.getAccountInfo(pda);
  if (!acc || acc.data.length !== LISTING_SIZE) return null;
  return decode(pda, acc.data as Buffer);
}

/** Open listings created by a given seller (for "My Listings"). */
export async function fetchListingsBySeller(
  connection: Connection,
  seller: PublicKey
): Promise<OnchainListing[]> {
  const accs = await connection.getProgramAccounts(DIAMONDS_SETTLEMENT_PROGRAM_ID, {
    filters: [
      { dataSize: LISTING_SIZE },
      { memcmp: { offset: OFF_SELLER, bytes: seller.toBase58() } },
    ],
  });
  return accs.map((a) => decode(a.pubkey, a.account.data as Buffer));
}

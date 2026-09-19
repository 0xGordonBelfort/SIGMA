import bs58 from "bs58";
// Validators for Solana / Bitcoin / Ethereum wallet addresses.
// Lightweight format checks — not full on-chain validation.

// Solana: base58, 32-44 chars
const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Bitcoin: legacy (1...), segwit script (3...), or bech32 (bc1...)
const BITCOIN_RE =
  /^(?:[13][a-km-zA-HJ-NP-Z1-9]{25,39}|bc1[a-z0-9]{25,87}|tb1[a-z0-9]{25,87})$/;

// Ethereum: 0x + 40 hex chars
const ETHEREUM_RE = /^0x[a-fA-F0-9]{40}$/;

// Dogecoin: legacy P2PKH (D…) or P2SH (9…/A…), Base58, 25-34 chars.
// Mirrors the same alphabet rules Bitcoin uses since Doge inherited the
// Bitcoin Base58 character set.
const DOGECOIN_RE = /^[D9A][a-km-zA-HJ-NP-Z1-9]{24,33}$/;

export function isValidSolana(addr: string): boolean {
  // The charset/length test is a cheap pre-filter, NOT the answer. Base58 in
  // the right alphabet at the right length still need not decode to 32 bytes:
  // "3333333333333333333333333333333333" (34 chars) passes the regex and is
  // not a Solana address.
  //
  // This matters because the result gates PAYOUT DESTINATIONS. An affiliate
  // who saves such a string then requests a claim has the payout attempted
  // against an address no Solana client can construct — the batch throws after
  // the rows are already marked `processing`, and the earnings sit there with
  // no path forward. A decode check is the difference between rejecting a
  // typo at the input and stranding real money later.
  if (!SOLANA_RE.test(addr)) return false;
  try {
    return bs58.decode(addr).length === 32;
  } catch {
    return false;
  }
}

export function isValidBitcoin(addr: string): boolean {
  return BITCOIN_RE.test(addr);
}

export function isValidEthereum(addr: string): boolean {
  return ETHEREUM_RE.test(addr);
}

export function isValidDogecoin(addr: string): boolean {
  return DOGECOIN_RE.test(addr);
}

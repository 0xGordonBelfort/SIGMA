// An address that looks right for its network, and that nobody can be paid at.
//
// Dollars sent to a coin's own address are gone: nobody has a key for it. It is the easiest one
// to copy by mistake, off the coin's page. So is one with a letter wrong, and an 0x address that
// is written in capitals and small letters says so itself.
//
// Pure, for both screens and for the server, which looks at more (api/withdrawals).

import { isAddress } from "viem";
import { quoteHasPrice } from "@/lib/marketTokens/dexscreener";
import { isNativeEvmToken, SIGMA_CHAINS } from "@/lib/wallets/chains";

export function wrongAddress(address: string): "DESTINATION_MISTYPED" | "DESTINATION_IS_A_COIN" | null {
  const evm = address.startsWith("0x");
  const letters = address.slice(2);
  if (evm && letters !== letters.toLowerCase() && letters !== letters.toUpperCase() && !isAddress(address)) return "DESTINATION_MISTYPED";
  // The dollars of each network, its own coin, and every stock. Whatever the network is: what
  // is a coin on one of them is nobody's wallet on the others.
  return (evm && isNativeEvmToken(address)) || SIGMA_CHAINS.some((chain) => quoteHasPrice(chain, address)) ? "DESTINATION_IS_A_COIN" : null;
}

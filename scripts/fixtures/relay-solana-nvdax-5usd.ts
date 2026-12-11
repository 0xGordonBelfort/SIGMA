// RECORDED, NOT HAND-WRITTEN: a Solana SAME-CHAIN stock buy: $5 of Solana USDC -> NVDAX (xStocks, Token-2022), Relay operation "swap".
//
// Provenance: POST https://api.relay.link/quote at 2026-12-11T10:05:31.304Z, with the
// request below, plus every address lookup table the response names, read
// from Solana mainnet (getAddressLookupTable) in the same run. Nothing was
// signed or sent.
//
// ⚠️ THE WALLET IS SYNTHETIC. `user` (and, same-chain, `recipient`) is a
// freshly generated keypair's public key that has never held funds; the Base
// recipient is 20 random bytes. No user of Sigma appears here — the repo is
// public. Relay answers a quote without checking the wallet's balance, which
// is why a never-funded key yields real instructions.
//
// Used only by scripts/verify-stock-spot-buy.ts (§12, §13), which drives
// src/lib/execution/relay.ts assembleSolanaRelayBuild() and
// src/lib/execution/feeLeg.ts against these bytes with no network. Re-record
// by quoting the same request again; never edit the bytes by hand.

type Open = { [k: string]: unknown };
export type RelayQuoteFixture = {
  recordedAt: string;
  request: Record<string, string | number>;
  /** Relay's /quote response, verbatim (only the fields the gate reads are typed). */
  response: Open & {
    requestId?: string;
    steps: Array<
      Open & {
        id?: string;
        kind?: string;
        items?: Array<
          Open & {
            data?: Open & {
              instructions?: Array<{
                programId: string;
                keys: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
                data: string;
              }>;
              addressLookupTableAddresses?: string[];
            };
          }
        >;
      }
    >;
    details?: Open & {
      currencyIn?: Open & { amount?: string };
      currencyOut?: Open & { amount?: string; currency?: Open & { decimals?: number; symbol?: string } };
    };
  };
  /** Each lookup table's addresses, in table order, as read from mainnet. */
  lookupTables: Record<string, string[]>;
};

export const RELAY_SOLANA_NVDAX_5USD: RelayQuoteFixture = {
 "recordedAt": "2026-12-11T10:05:31.304Z",
 "request": {
  "user": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
  "recipient": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
  "originChainId": 792703809,
  "destinationChainId": 792703809,
  "originCurrency": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "destinationCurrency": "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
  "amount": "5000000",
  "tradeType": "EXACT_INPUT",
  "slippageTolerance": "100"
 },
 "response": {
  "requestId": "0x1796983530c6d628fc28cbd5f4b17a05fc4f2df3b27adbd9f8ec73b65b3b3c46",
  "steps": [
   {
    "id": "swap",
    "action": "Confirm transaction in your wallet",
    "description": "Swapping USDC for NVDAx",
    "kind": "transaction",
    "items": [
     {
      "status": "incomplete",
      "data": {
       "instructions": [
        {
         "keys": [
          {
           "pubkey": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
           "isSigner": true,
           "isWritable": true
          },
          {
           "pubkey": "HXP9XU85jedfsNyWp2KweJ5wJLmPojdFiEj9bx1TNdwb",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "11111111111111111111111111111111",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
           "isSigner": false,
           "isWritable": false
          }
         ],
         "programId": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
         "data": ""
        },
        {
         "keys": [
          {
           "pubkey": "HXP9XU85jedfsNyWp2KweJ5wJLmPojdFiEj9bx1TNdwb",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "Q4UmPB9hKMw3ERqksavS9oEpNo2eWG4ffkWg7wHa9j6",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
           "isSigner": true,
           "isWritable": false
          }
         ],
         "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
         "data": "034c1d000000000000"
        },
        {
         "keys": [
          {
           "pubkey": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
           "isSigner": true,
           "isWritable": true
          },
          {
           "pubkey": "3n5ZErknEbFWkox9QfX4qdTddLqj6eGHUNfrAMtVh2yK",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "11111111111111111111111111111111",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
           "isSigner": false,
           "isWritable": false
          }
         ],
         "programId": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
         "data": "01"
        },
        {
         "keys": [
          {
           "pubkey": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
           "isSigner": true,
           "isWritable": false
          },
          {
           "pubkey": "HXP9XU85jedfsNyWp2KweJ5wJLmPojdFiEj9bx1TNdwb",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "3n5ZErknEbFWkox9QfX4qdTddLqj6eGHUNfrAMtVh2yK",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "3n5ZErknEbFWkox9QfX4qdTddLqj6eGHUNfrAMtVh2yK",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "goonuddtQRrWqqn5nFyczVKaie28f3kDkHWkHtURSLE",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "8hotzuT21Lj9ekjHV7GBBxp8NaaCDk5MVx7d7GmKdc17",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "3n5ZErknEbFWkox9QfX4qdTddLqj6eGHUNfrAMtVh2yK",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "HXP9XU85jedfsNyWp2KweJ5wJLmPojdFiEj9bx1TNdwb",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "CEcVHc3TGdUwD9TwmnKe3X8MXQVijxAdSJYC4bP2WMay",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "AtPB598R5EaKG8sHuW9DdHCqkttr8M8EnKPKvgqZxsvn",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "95r5fMBEBBJf1PuWhfjpmBmyNW54yoNZtGRjpzQfjoBm",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "BNrK9LpEn65QA4TyBLVSMdngW3XHj3xLfFPwGdCBv8wV",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "Sysvar1nstructions1111111111111111111111111",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "J1to1yufRnoWn81KYg1XkTWzmKjnYSnmE2VY8DGUJ9Qv",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "9mYEd71VzXZoa8a3B3Zw5TG6C3N7qLRGnw2JdtocsrrS",
           "isSigner": false,
           "isWritable": false
          }
         ],
         "programId": "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
         "data": "e517cb977ae3ad2a01000000cc01640001f42d4c0000000000bb433c0000000000640000"
        },
        {
         "keys": [
          {
           "pubkey": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
           "isSigner": true,
           "isWritable": true
          },
          {
           "pubkey": "F7p3dFrjRTbtRp8FRF6qHLomXbKRBzpvBLjtQcfcgmNe",
           "isSigner": false,
           "isWritable": true
          }
         ],
         "programId": "11111111111111111111111111111111",
         "data": "020000000000000000000000"
        },
        {
         "keys": [],
         "programId": "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
         "data": "307831373936393833353330633664363238666332386362643566346231376130356663346632646633623237616462643966386563373362363562336233633436"
        }
       ],
       "addressLookupTableAddresses": [
        "Hm9fUgcn7qwDaiNTFiGh6pNtVATgnaRcmK6Bbx6EMZfP",
        "G7KyhyxSAa2NkfHFMKaJXs7b6PMVmXMk9UG6G2TuC7VT"
       ]
      },
      "check": {
       "endpoint": "/intents/status?requestId=0x1796983530c6d628fc28cbd5f4b17a05fc4f2df3b27adbd9f8ec73b65b3b3c46",
       "method": "GET"
      }
     }
    ],
    "requestId": "0x1796983530c6d628fc28cbd5f4b17a05fc4f2df3b27adbd9f8ec73b65b3b3c46"
   }
  ],
  "fees": {
   "gas": {
    "currency": {
     "chainId": 792703809,
     "address": "11111111111111111111111111111111",
     "symbol": "SOL",
     "name": "Solana",
     "decimals": 9,
     "metadata": {
      "logoURI": "https://upload.wikimedia.org/wikipedia/en/b/b9/Solana_logo.png",
      "verified": true
     }
    },
    "amount": "19000",
    "amountFormatted": "0.000019",
    "amountUsd": "0.001090",
    "minimumAmount": "19000"
   },
   "relayer": {
    "currency": {
     "chainId": 792703809,
     "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
     "symbol": "USDC",
     "name": "USD Coin",
     "decimals": 6,
     "metadata": {
      "logoURI": "https://coin-images.coingecko.com/coins/images/6319/large/usdc.png?1696506694",
      "verified": true
     }
    },
    "amount": "7500",
    "amountFormatted": "0.0075",
    "amountUsd": "0.007499",
    "minimumAmount": "7500"
   },
   "relayerGas": {
    "currency": {
     "chainId": 792703809,
     "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
     "symbol": "USDC",
     "name": "USD Coin",
     "decimals": 6,
     "metadata": {
      "logoURI": "https://coin-images.coingecko.com/coins/images/6319/large/usdc.png?1696506694",
      "verified": true
     }
    },
    "amount": "0",
    "amountFormatted": "0.0",
    "amountUsd": "0",
    "minimumAmount": "0"
   },
   "relayerService": {
    "currency": {
     "chainId": 792703809,
     "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
     "symbol": "USDC",
     "name": "USD Coin",
     "decimals": 6,
     "metadata": {
      "logoURI": "https://coin-images.coingecko.com/coins/images/6319/large/usdc.png?1696506694",
      "verified": true
     }
    },
    "amount": "7500",
    "amountFormatted": "0.0075",
    "amountUsd": "0.007499",
    "minimumAmount": "7500"
   },
   "app": {
    "currency": {
     "chainId": 792703809,
     "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
     "symbol": "USDC",
     "name": "USD Coin",
     "decimals": 6,
     "metadata": {
      "logoURI": "https://coin-images.coingecko.com/coins/images/6319/large/usdc.png?1696506694",
      "verified": true
     }
    },
    "amount": "0",
    "amountFormatted": "0.0",
    "amountUsd": "0",
    "minimumAmount": "0"
   }
  },
  "details": {
   "operation": "swap",
   "sender": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
   "recipient": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
   "currencyIn": {
    "currency": {
     "chainId": 792703809,
     "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
     "symbol": "USDC",
     "name": "USD Coin",
     "decimals": 6,
     "metadata": {
      "logoURI": "https://coin-images.coingecko.com/coins/images/6319/large/usdc.png?1696506694",
      "verified": true
     }
    },
    "amount": "5000000",
    "amountFormatted": "5.0",
    "amountUsd": "4.999050",
    "minimumAmount": "5000000"
   },
   "currencyOut": {
    "currency": {
     "chainId": 792703809,
     "address": "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
     "symbol": "NVDAx",
     "name": "NVIDIA xStock",
     "decimals": 8,
     "metadata": {
      "logoURI": "https://coin-images.coingecko.com/coins/images/55633/large/Ticker_NVDA__Company_Name_NVIDIA_Corp__size_200x200_2x.png?1746862704",
      "verified": false
     }
    },
    "amount": "3949499",
    "amountFormatted": "0.03949499",
    "amountUsd": "4.992101",
    "minimumAmount": "3910005"
   },
   "totalImpact": {
    "usd": "-0.006949",
    "percent": "-0.14"
   },
   "swapImpact": {
    "usd": "0.000550",
    "percent": "0.01"
   },
   "expandedPriceImpact": {
    "swap": {
     "usd": "0"
    },
    "execution": {
     "usd": "0"
    },
    "relay": {
     "usd": "-0.007499"
    },
    "app": {
     "usd": "0"
    },
    "sponsored": {
     "usd": "0"
    }
   },
   "rate": "0.007910864296444668",
   "slippageTolerance": {
    "total": "100",
    "origin": {
     "usd": "0.049422",
     "value": "39494",
     "percent": "0.99"
    },
    "destination": {
     "usd": "0",
     "value": "0",
     "percent": "0"
    }
   },
   "timeEstimate": 0,
   "userBalance": "0",
   "isFixedRate": false,
   "route": {
    "origin": {
     "inputCurrency": {
      "currency": {
       "chainId": 792703809,
       "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
       "symbol": "USDC",
       "name": "USD Coin",
       "decimals": 6,
       "metadata": {
        "logoURI": "https://coin-images.coingecko.com/coins/images/6319/large/usdc.png?1696506694",
        "verified": true
       }
      },
      "amount": "5000000",
      "amountFormatted": "5.0",
      "amountUsd": "4.999050",
      "minimumAmount": "5000000"
     },
     "outputCurrency": {
      "currency": {
       "chainId": 792703809,
       "address": "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
       "symbol": "NVDAx",
       "name": "NVIDIA xStock",
       "decimals": 8,
       "metadata": {
        "logoURI": "https://coin-images.coingecko.com/coins/images/55633/large/Ticker_NVDA__Company_Name_NVIDIA_Corp__size_200x200_2x.png?1746862704",
        "verified": false
       }
      },
      "amount": "3949499",
      "amountFormatted": "0.03949499",
      "amountUsd": "4.992101",
      "minimumAmount": "3910005"
     },
     "router": "jupiter"
    },
    "destination": {
     "inputCurrency": {
      "currency": {
       "chainId": 792703809,
       "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
       "symbol": "USDC",
       "name": "USD Coin",
       "decimals": 6,
       "metadata": {
        "logoURI": "https://coin-images.coingecko.com/coins/images/6319/large/usdc.png?1696506694",
        "verified": true
       }
      },
      "amount": "5000000",
      "amountFormatted": "5.0",
      "amountUsd": "4.999050",
      "minimumAmount": "5000000"
     },
     "outputCurrency": {
      "currency": {
       "chainId": 792703809,
       "address": "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
       "symbol": "NVDAx",
       "name": "NVIDIA xStock",
       "decimals": 8,
       "metadata": {
        "logoURI": "https://coin-images.coingecko.com/coins/images/55633/large/Ticker_NVDA__Company_Name_NVIDIA_Corp__size_200x200_2x.png?1746862704",
        "verified": false
       }
      },
      "amount": "3949499",
      "amountFormatted": "0.03949499",
      "amountUsd": "4.992101",
      "minimumAmount": "3910005"
     },
     "router": "jupiter"
    }
   }
  },
  "deprecation": {
   "message": "POST /quote is deprecated. Migrate to POST /quote/v3 with an API key or access token. Relay reduces the POST /quote rate limit in stages from January 9, 2027. Relay retires POST /quote on February 23, 2027.",
   "deprecatedAt": "2026-11-25T00:00:00Z",
   "migrationGuide": "https://docs.relay.link/references/api/api_guides/migrating-to-quote-v3",
   "throttledFrom": "2027-01-09T00:00:00Z",
   "sunsetAt": "2027-02-23T00:00:00Z",
   "successor": "https://api.relay.link/quote/v3"
  }
 },
 "lookupTables": {
  "Hm9fUgcn7qwDaiNTFiGh6pNtVATgnaRcmK6Bbx6EMZfP": [
   "99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2",
   "Dodg2HifwU8rmaVVyMyUZDGTRbqAJTyVYxXPwcbNpBKc",
   "7uTT8Xi5RWXzy7h9XL244GRgEycDYDhLjr3ZyNdXi8pZ",
   "6GpvpHXBJA7pW8gP9KEXBJ2spNyydmbY5Q4nbdoo5TeT",
   "DPArtTLbEqa6EuXHfL5UFLBZhFjiEXWRudhvXDrjwXUr",
   "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
   "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
   "4nvJ5zWdVspxJiNZzB127U6amPH98SFFkBx2JZrAduia",
   "58uq9pWmY52bqZrnJ6JQBv4wRQZWZrBWdBHjwhGmFJxF",
   "F7p3dFrjRTbtRp8FRF6qHLomXbKRBzpvBLjtQcfcgmNe",
   "Q4UmPB9hKMw3ERqksavS9oEpNo2eWG4ffkWg7wHa9j6",
   "A2sPEp16HY5pqxrSeyb78wevY1UQtuoBAGXmG3TNmaU9",
   "H2DG3qk1cRqBUmRNjJ2fsGrGs47NQk5VRBLt1AevW8m2",
   "6xzryoSxj7bFHRuEJj9CwTCiWtuDTMm8v178tEZubRoD",
   "11111111111111111111111111111111",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
   "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
   "DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "4QjpJDWpae3Gx8mL5ER3g1c3XVpSufh9LDYeHd344xSd",
   "Q4UmPB9hKMw3ERqksavS9oEpNo2eWG4ffkWg7wHa9j6",
   "DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH",
   "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
   "So11111111111111111111111111111111111111112",
   "HEkY3qZJf74vxWQvK8HdQmye6MbEQBoGETsVuMJeBwr9",
   "4j5AnUUc6fWZPBAMiRyKjHrJUQCpr8XKaXsorGvFW8eo",
   "8KiZbuD4hKJvkwusw93QwmiaxYUUDUCstPHqWmmBzAvj",
   "BpeKU6jjmdXeECar8XUJJAkPp2poyDG6ZsXFc84yEyku",
   "28L977hKcnHyARMwJvmFFRnrKqjTVBxghUYxgtw7KoEL",
   "3ven5Enyof2i3PHB4FgyNHHh8fjzwUmgif23ztsT2s18",
   "EQWKuHwiZ47X7xuRJKs8JoUydZH8Yk9fZkGFpX3JHGuG",
   "ousd2mJsPEckLHcSCDxyKD7NDGARZcfLbDZkKiatYHB",
   "Dzk6FuhgNXiNcXYbKW5F1NnbAquxV4p6qidy3aqXc6jL",
   "3KGhjS95T6nTHezMLrWY8RePYfXRNJVy2FVoyu7kwk93",
   "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH",
   "6Eg96wnwFVrTqwCbypNizGd2oKCHrRWCRt8kXHZk6sgM",
   "ETDCe92KXD7BX1vSnGHDf72C2vaJ8gYnfcYCTxsbA9fK"
  ],
  "G7KyhyxSAa2NkfHFMKaJXs7b6PMVmXMk9UG6G2TuC7VT": [
   "CEcVHc3TGdUwD9TwmnKe3X8MXQVijxAdSJYC4bP2WMay",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "goonuddtQRrWqqn5nFyczVKaie28f3kDkHWkHtURSLE",
   "AtPB598R5EaKG8sHuW9DdHCqkttr8M8EnKPKvgqZxsvn",
   "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
   "8hotzuT21Lj9ekjHV7GBBxp8NaaCDk5MVx7d7GmKdc17",
   "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh",
   "BNrK9LpEn65QA4TyBLVSMdngW3XHj3xLfFPwGdCBv8wV",
   "Sysvar1nstructions1111111111111111111111111",
   "J1to1yufRnoWn81KYg1XkTWzmKjnYSnmE2VY8DGUJ9Qv",
   "9mYEd71VzXZoa8a3B3Zw5TG6C3N7qLRGnw2JdtocsrrS",
   "95r5fMBEBBJf1PuWhfjpmBmyNW54yoNZtGRjpzQfjoBm",
   "A1BBtTYJd4i3xU8D6Tc2FzU6ZN4oXZWXKZnCxwbHXr8x",
   "So11111111111111111111111111111111111111112",
   "6xRLpB7mcSvQ38nHPe8fg7JFX9kbV9UgpuPS61ke7sLn",
   "78PYM7GSPpBX59aoo9D6xWsBKicU2MjiTBV3fT4krUSD",
   "8ePzPEyHxyqCKVc51CsZxvLnjpMJY2J8nqEEK2BV4FGM",
   "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
   "461WvyiwcM4Qdj96ow7SCb85TkKUibSW8wdWgzHZUjqc",
   "FvoufxjQxJ22HMW8GXaybb7Hwas7orJjiwiWwxJ8PCfB",
   "DXCfpciAhxvdGaTvV1rJhoGSYaSr2LdeR36uNskULvRE",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "GLW6JDi5PtQr65tFh7m793NnYJ85QaPciBxkgtHqAdN8",
   "GthSBUYEMN8SFQ9bgFMNv1AgZ1ekB1YrEgj7NwJJ1Fce",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "B99xEKmeKk8UYj7Z3wo1u8U62CqsV6MB4hdv7i4xpump",
   "34igqEJCtnB1KM3XTEda3mJeiDbZpKu1862sEtr29yzz",
   "EW2Ng7jJQ6jVq9V3NCq9x3oy2BQfBoitV7Bd4jHC5gqH",
   "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
   "Gj2QePLCJuDMgnwJY52qZq8vKmtXK7gFaxBPAjTEgojN",
   "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
   "So11111111111111111111111111111111111111112",
   "5YEBzCiKhR1iqchCE8uU6uQvX45Z1fFPZr2AGyKLCYbK",
   "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "So11111111111111111111111111111111111111112",
   "3ZQvkAr2qdvPhHWKEbag84W15Lefcwzy1onKu6buFcKD",
   "CVU6QRwpHz94UGyPFFehm1G1sFYRH7xDk9UhZ9RApump",
   "7XVLPiLDFaU8RYPZhgiT93HJznHksmq8tzhujGtaCyis",
   "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
   "D4FPEruKEHrG5TenZ2mpDGEfu1iUvTiqBxvpU8HLBvC2",
   "4SuhWDF1od9TyJfXYbVayNiv5i6xT7zHmQFxyU1KbYwG",
   "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL",
   "So11111111111111111111111111111111111111112",
   "DKEJdhXKvXcWmZUcJxTvnTGSYwM5CtLntuJrwvyWcQoX",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "Ccse56tTiMwASpVuJmXaeyxiHUSKia8r1KSzGF2EyN1C",
   "47UHqxBJUnqRhAEq3ozzp54Njk3rfJF9jMHZbLZwH3Fw",
   "9Mgo8Z75s7cAfDtbhJbr2V7ibr3ProxtHVyXjT4n7U3Q",
   "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
   "BNuG548MPjUs6GaSGy83ofTLg6d8dVuAjhSn7mAJUdNS",
   "6XXw8RtTDwNgpXH8xFUzaj3kYDeUhEKQq2ijPWSk4s9k",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
   "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
   "So11111111111111111111111111111111111111112",
   "Av13dPmVGML1MwyMLf8vUSscmg4gqaXYfsJubdFV65DA",
   "BqaZiuYoDGSQKMVbn6ALSQzuNNNChKEeUR7HDpwqQNvu",
   "Ge1NHD5LyNWfZRjtE1DrjYBauGrX2txRXQovbPn4BFpq",
   "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
   "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
   "DD3wfprkzE1E3BvRtA9opyP455xe3Vmu7XUbTBUrWsPv",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
   "HE2vMxeKbyorMqnqyhxqTjAdLbrmLc7JaU8qu9JJNX3e",
   "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
   "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
   "GHAgf97Y4xsfRX61WoEx3b9mg6iDMQD6AsgnzEKopump",
   "8GS9oMwJq64GMPSWXTWpiVA34nJiA83nQPyPqEq58ezw",
   "6nPvDGZ2vLnXpNuJePvdTuMnSWsmGm9NeMz6Rc5ZZqrK",
   "So11111111111111111111111111111111111111112",
   "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
   "9oHBZFhKfQiZyaWv5xZw1FWT1ApVA8Z4yC3MsCe1xh1A",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "9y3DZrAJMF94zYtS5s9iRr6pD1P2SB9G4rExGwPwrBdv",
   "GP1sHpSNZN73eba4EnzaToQnjk7vKKBwAHVmTgbz541r",
   "BrDXKwjVjrPdj9JXu1JeG1iWvWNzTpMFRnAEx9afQqHM",
   "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL",
   "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
   "D4FPEruKEHrG5TenZ2mpDGEfu1iUvTiqBxvpU8HLBvC2",
   "GEzhZ1RcVnBJkUXgm7YwqFki16xeBxhdfQXQue4Hbonk",
   "FAqcfbepMuXcmVvrKEfEhFthwAz56Tn7mhTgpDmmm5X7",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB",
   "2RsDBDoo1Z2egdGwMFQzaZDbgRANV7GRyNDi8PNvAmpC",
   "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "7tjSccUpqzpQJaevGpBJpHw2HURKoqRG6n71dNkGCdLG",
   "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC",
   "8duS8NhNpuPsmcM1TToem8aqz1FoogrnwtSUmHVrzBXg",
   "3rmHSu74h1ZcmAisVcWerTCiRDQbUrBKmcwptYGjHfet",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "5XDX1k23mxD5fFi7NGpxTLtVHGkJriXCKuxtMMn4HtSx",
   "So11111111111111111111111111111111111111112",
   "8LaijyZK3wkbKy7eUPVvrhpYwTMkmXJ6MAFjC7upM999",
   "So11111111111111111111111111111111111111112",
   "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
   "GAFuhgcd328SkkBYHpfadzmef9hTGAFRCi9QoCnsZQug",
   "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
   "3uyx1r8AFsqfrLAqqAympTE32TU9p4pza3UCFeMapbKs",
   "3fLcSZfnTAj4NsNeLGVuaAsrQCXmdDUbtfU4hUnTVnqh",
   "GsfXgH8NE3AKL5dY1YFRS5DQDRrsfHZ35UoiEqjRgeK2",
   "BqaZiuYoDGSQKMVbn6ALSQzuNNNChKEeUR7HDpwqQNvu",
   "FFtSPenYnfdi3ouSuQWRGmZxEmKkTvJpUKVrm1TknRgz",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
   "So11111111111111111111111111111111111111112",
   "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
   "AktftA98kSWAxn6kVSoqBXBELUArjKu2H9WmKB48ULFY",
   "E3rCbsHp5mTjQBB8q5bakca2CD3Lx4VT5yp2pBtkRqyX",
   "BqaZiuYoDGSQKMVbn6ALSQzuNNNChKEeUR7HDpwqQNvu",
   "2pqnSzPoqdJ8jD4ygxophP3buh6PR8jBq5jKaFjXUAeY",
   "HedvNMptVSPVGcAk43HYADfhdEmyQpbi88sKDjpbpump",
   "BjiMzpkWZPS8tyiXUEQ4BJmnZXvfjEeFi6qeekPWLf7p",
   "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
   "9brhedcmMhwjEgugZW8RzkjAgPbExoPt83oVEQFnWW4z",
   "BqaZiuYoDGSQKMVbn6ALSQzuNNNChKEeUR7HDpwqQNvu",
   "GYH1Gae1wJytMSvMvw8JVcv7nuAbxi8i9erNVbERnzXd",
   "7PewWTVvj6r9imAivdJe6ni6wK9fffQQVxWugjfdu7BW",
   "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
   "So11111111111111111111111111111111111111112",
   "AVdiQeuqSoPaTTQEwxsS725mZo5ALh62dqpqv5B9pump",
   "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "7Rj3ZkWgEPpoyWpJNP1XAsPSReK6aKiuFGHMuXwKWDfe",
   "BqaZiuYoDGSQKMVbn6ALSQzuNNNChKEeUR7HDpwqQNvu",
   "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
   "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
   "E6VRhnCz2LedtycEyT4272wafWZwv3aR2JWwu1Cki8YS",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "BqaZiuYoDGSQKMVbn6ALSQzuNNNChKEeUR7HDpwqQNvu",
   "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
   "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
   "So11111111111111111111111111111111111111112",
   "6rVkF4HSgy1jrnC3HogfRgPHrq4CtLg5f11URpsC4i9D",
   "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
   "7Bm74j86B8PvVzXzDsJZh7C8jonj37uPiQjyWUK9SRDt",
   "G65wPAbtpqtdUhG4Ja1u1otD2ACm5eaBLc4Qb94TFJww",
   "3HraMKMRAFWVx39NtBKqQXupDGVmd7Tetx6SShdTR2WH",
   "9p71Z6HyUkB3h2PfGnLVR16PR5jn9bjhq1ytGjjXJajU",
   "So11111111111111111111111111111111111111112",
   "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1",
   "33ouUYb1SrGTPBGvrGTo3w4eLgVcvmZJGAFb75ch1b9c",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
   "APJAA4P2G99R7dityZrPNGJ2bLeknLMFcsGjMqh3Qcve",
   "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
   "tY8ZoJZ4aM1hAas4Gu7D9qvLnG87J6LdhnFidkHPvv9",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "A61mpaeRYApc3tuUktV65ZQgDHeHQNPSeu638PWSiGg7",
   "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
   "ASTERYpc2EhivYWSbtuWPuCMdXtZGmHwtH93NqYVw45Z",
   "A1BBtTYJd4i3xU8D6Tc2FzU6ZN4oXZWXKZnCxwbHXr8x",
   "9gXrK6H3sJFeKS8EtqEyJoPVFLMt3ckigsBb25WRxdnM",
   "6wbxHR7GdDut5t3uTUZ2m3c494bgB4V4bFkD8FdvLSd3",
   "8Pgz4YBFqMpqVfZDEFvXRuuoU4xQRhSWATRiWYpvfcav",
   "Bi1TFhYfJWqGaqsd1aKQ53MuabAxYupA39deYDKRUS5V",
   "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
   "HB11vxPW7JxWRxi9ZraXBH4ae93pbiEpSbXQdLJBtRSc",
   "DQeN7dZyQvXKT7YwmgqyuC7AYFkwMoP7RwtucsDEdfYZ",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "3wiM1o9wq2EK49kMpJv193GdNKbz38BPaiwDqwBENmqP",
   "AEW3pLT42fWHjGURTpTR7qNv5ZVrzyodYU81a8reHktK",
   "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
   "B79G1jiA9staWMmPZYppj377hSj6oh2AL1DTw654HqN1",
   "Gef7NEdHmc7WgtgCM3SBNeqX1XBXN7H8tN1adP6BBbi",
   "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
   "A8mpZJpmqjhJz22cNJZXR5rHsDPJPKwgE6n3tCWNSfjP",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "2Td2zQz2Y3hkFHzTkgaGYQf9Pxz5gFMX7kZ8irGBooQM",
   "HGzpWFLN4kk9U9Qd3zxhgGqzQmxPNYpJ6g6GdxQrH6wE",
   "SNAPcESrvnH8yUdgeMF6xm1hym9b6hW6s8YeqeHdZFz",
   "EzvfkzSpyF5cfEzNUKuB2pCkxRj1gLYT9Dcc8u7pcaGu",
   "5cjcW9wExnJJiqgLjq7DEG75Pm6JBgE1hNv4B2vHXUW6",
   "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
   "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
   "6BmccjA2fasFpr9nMof8GhP3tjYrkh99xwwuCB5hmRDo",
   "AQLsehLhxxDRaoFtq7aJL18YixHtHX4hEXqTWQTqBvme",
   "8N3GDaZ2iwN65oxVatKTLPNooAVUJTbfiVJ1ahyqwjSk",
   "C2aFPdENg4A2HQsmrd5rTw5TaYBX5Ku887cWjbFKtZpw",
   "5jCsNi3Vwncq2cY8YtfdUs9pxFJBeptvkziveyKsxDvX",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "Ec5U5mUDvyATZjTkaKQzCGYYHk2vehrmAVJuQz21LYeC",
   "5eH8qr9aEurKcE6BPJU7AYAGtcMVP39Eg4gsoE7cjTg6",
   "EAN7utdjyxhKVaqA69DRyxW5ffBhnidRZfifmfhwUgPm",
   "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
   "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
   "So11111111111111111111111111111111111111112",
   "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
   "BqaZiuYoDGSQKMVbn6ALSQzuNNNChKEeUR7HDpwqQNvu",
   "2yQTQxQptBW58g2ifmoB6fxgtK8unsewXexpqJvFGp47",
   "GKb1LfJ1kwhdnQxzQtUvxTXBgqEU8qSkq5K5YAjpPhvv",
   "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
   "HyLXondhNhGkvWPXr8z4EPSgZNRRs4j8BHdyqMdVpump",
   "Aoz91E2t9rDFNH7dp1dhKtBjtTCy7ym8EZ11BxiJJ1aV",
   "DWyYYiM8eatLR64Ukh33meQ2F1RW4BPDWkbe4HwvNzpj",
   "8efoN3H2VoitWk6BRoeV4k32gecH641btArSVWr5oqkJ",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "AUwFLnwob4W4zSv9bMZjgxkxfsEmHccbMF4HZXh72gpY",
   "ANLb5bwrbUXy9uKJAh7Ywp2ChzZZpbzBp5qCcEuEvpFM",
   "ANvsL4A6tJKAXJsPg7XVSHQA7KYmFcpW42jPuhVtpump",
   "BqaZiuYoDGSQKMVbn6ALSQzuNNNChKEeUR7HDpwqQNvu",
   "EjMQBRPnqbKwgsEqhUWMizcpmEsZnWMf47QVEwauCuMd",
   "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
   "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
   "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "8hJUz2ggdXTTJMvDayWiJXamJKd9vT1dtSLQgf8qpump",
   "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
   "Ey9HE12XniRcSWHzgAPwJvcCysqig2TBdzMEVkF9NtKc",
   "7LoeGQLJAnCFXjuPNgDTVMkTG4pPAHw46QBTh7PvpPwz",
   "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
   "So11111111111111111111111111111111111111112",
   "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
   "qkYdTGRPHbWTWuBMz45bCiU6a23axRqf6sBHm9295WY",
   "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
   "TM8viAUP2qC5QkpPe4RRedkznTk6NpqEEGGnYi7EFDv",
   "4LdBJt5bm7dahzpmDmGDk1U9rVM3fmJT8oT9HwSNMhZo",
   "CFcxZGEqMmXnUNeBU6DaQF9CZfHb82hChNhrZTbRoADx",
   "7mLBRfcHZDL4SozTZmRPnPwaer5aFq5phpvYCwFUpump",
   "BqaZiuYoDGSQKMVbn6ALSQzuNNNChKEeUR7HDpwqQNvu",
   "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
   "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
   "5XYDD8RWP4GSy8uBSsq2WsTPsHQKLFkCJC62aBP7ZRAM",
   "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "8ed3uFoqAUMiq842LJ5PUE1WDgEHXnSj88fHcEJTkDdP",
   "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
   "2QaCMPE2ZntENJULhhivYB7dBuBPdtvwJ9n8Ug3fpump",
   "6CM9LhPwSxaGzfri11uWaLxYrefH7Q5rokjTLpx1EFQ4",
   "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
   "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
   "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
   "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
   "BqaZiuYoDGSQKMVbn6ALSQzuNNNChKEeUR7HDpwqQNvu",
   "68h5zW1FR9aVHzbDm3VkgQFNPeegtRDZXt7ywfdNvDH9",
   "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw",
   "So11111111111111111111111111111111111111112"
  ]
 }
};

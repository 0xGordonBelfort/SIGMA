// RECORDED, NOT HAND-WRITTEN: a CROSS-CHAIN stock buy: $5 of Solana USDC -> NVDAc on Base, Relay operation "deposit" (the Solana source transaction only).
//
// Provenance: POST https://api.relay.link/quote at 2026-12-11T10:05:32.000Z, with the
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

export const RELAY_SOLANA_TO_BASE_NVDAC_5USD: RelayQuoteFixture = {
 "recordedAt": "2026-12-11T10:05:32.000Z",
 "request": {
  "user": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
  "recipient": "0x2a979c56030f7a9e443778bea292dd9f5f038ef8",
  "originChainId": 792703809,
  "destinationChainId": 8453,
  "originCurrency": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "destinationCurrency": "0xb20000000000000000000078ee7ce2fE4908108C",
  "amount": "5000000",
  "tradeType": "EXACT_INPUT",
  "slippageTolerance": "100"
 },
 "response": {
  "requestId": "0x17969835316cfd65e17aa1846b6910b3bdd660c592794b465a39ebbf44bb9cee",
  "steps": [
   {
    "id": "deposit",
    "action": "Confirm transaction in your wallet",
    "description": "Depositing funds to the relayer to execute the swap for NVDAc",
    "kind": "transaction",
    "items": [
     {
      "status": "incomplete",
      "data": {
       "instructions": [
        {
         "keys": [
          {
           "pubkey": "Dodg2HifwU8rmaVVyMyUZDGTRbqAJTyVYxXPwcbNpBKc",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
           "isSigner": true,
           "isWritable": true
          },
          {
           "pubkey": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "7uTT8Xi5RWXzy7h9XL244GRgEycDYDhLjr3ZyNdXi8pZ",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "HXP9XU85jedfsNyWp2KweJ5wJLmPojdFiEj9bx1TNdwb",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "4nvJ5zWdVspxJiNZzB127U6amPH98SFFkBx2JZrAduia",
           "isSigner": false,
           "isWritable": true
          },
          {
           "pubkey": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
           "isSigner": false,
           "isWritable": false
          },
          {
           "pubkey": "11111111111111111111111111111111",
           "isSigner": false,
           "isWritable": false
          }
         ],
         "programId": "99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2",
         "data": "0b9c60da27a3b413404b4c0000000000b844912320179b3b37170b94961366815ce9c0dae7e4f655e2f9c4cb5b891bd3"
        }
       ],
       "addressLookupTableAddresses": [
        "Hm9fUgcn7qwDaiNTFiGh6pNtVATgnaRcmK6Bbx6EMZfP"
       ]
      },
      "check": {
       "endpoint": "/intents/status?requestId=0x17969835316cfd65e17aa1846b6910b3bdd660c592794b465a39ebbf44bb9cee",
       "method": "GET"
      }
     }
    ],
    "requestId": "0x17969835316cfd65e17aa1846b6910b3bdd660c592794b465a39ebbf44bb9cee",
    "depositAddress": ""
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
    "amount": "52542",
    "amountFormatted": "0.052542",
    "amountUsd": "0.052532",
    "minimumAmount": "52542"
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
    "amount": "23917",
    "amountFormatted": "0.023917",
    "amountUsd": "0.023912",
    "minimumAmount": "23917"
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
    "amount": "28625",
    "amountFormatted": "0.028625",
    "amountUsd": "0.028620",
    "minimumAmount": "28625"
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
   },
   "subsidized": {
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
   "recipient": "0x2a979c56030f7a9e443778bea292dd9f5f038ef8",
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
     "chainId": 8453,
     "address": "0xb20000000000000000000078ee7ce2fe4908108c",
     "symbol": "NVDAc",
     "name": "NVIDIA Corporation",
     "decimals": 8,
     "metadata": {
      "logoURI": "https://coin-images.coingecko.com/coins/images/102175596/large/nvda_200x200.png?1787068801",
      "verified": false
     }
    },
    "amount": "3933597",
    "amountFormatted": "0.03933597",
    "amountUsd": "4.963576",
    "minimumAmount": "3894260"
   },
   "refundCurrency": {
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
   "totalImpact": {
    "usd": "-0.035474",
    "percent": "-0.71"
   },
   "swapImpact": {
    "usd": "0.017058",
    "percent": "0.34"
   },
   "expandedPriceImpact": {
    "swap": {
     "usd": "0.015933"
    },
    "execution": {
     "usd": "-0.043911"
    },
    "relay": {
     "usd": "-0.007497"
    },
    "app": {
     "usd": "0"
    },
    "sponsored": {
     "usd": "0"
    }
   },
   "rate": "0.007867194",
   "slippageTolerance": {
    "total": "100",
    "origin": {
     "usd": "0.000000",
     "value": "0",
     "percent": "0.00"
    },
    "destination": {
     "usd": "0.049636",
     "value": "39337",
     "percent": "1.00"
    }
   },
   "timeEstimate": 1,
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
     "router": "relay"
    },
    "destination": {
     "inputCurrency": {
      "currency": {
       "chainId": 8453,
       "address": "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
       "symbol": "USDC",
       "name": "USD Coin",
       "decimals": 6,
       "metadata": {
        "logoURI": "https://coin-images.coingecko.com/coins/images/6319/large/usdc.png?1696506694",
        "verified": true
       }
      },
      "amount": "4947458",
      "amountFormatted": "4.947458",
      "amountUsd": "4.946518",
      "minimumAmount": "4947458"
     },
     "outputCurrency": {
      "currency": {
       "chainId": 8453,
       "address": "0xb20000000000000000000078ee7ce2fe4908108c",
       "symbol": "NVDAc",
       "name": "NVIDIA Corporation",
       "decimals": 8,
       "metadata": {
        "logoURI": "https://coin-images.coingecko.com/coins/images/102175596/large/nvda_200x200.png?1787068801",
        "verified": false
       }
      },
      "amount": "3933597",
      "amountFormatted": "0.03933597",
      "amountUsd": "4.963576",
      "minimumAmount": "3894260"
     },
     "router": "nordstern"
    }
   }
  },
  "protocol": {
   "v2": {
    "orderId": "0xb844912320179b3b37170b94961366815ce9c0dae7e4f655e2f9c4cb5b891bd3",
    "hubType": "onchain",
    "orderData": {
     "version": "v1",
     "solverChainId": "base",
     "solver": "0xf70da97812cb96acdf810712aa562db8dfa3dbef",
     "salt": "0xd945a61d3d7b3997d8e00f47ceee96d1bd3c7a248b79e53384e578b0dbea7df6",
     "inputs": [
      {
       "payment": {
        "chainId": "solana",
        "currency": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "amount": "5000000",
        "weight": "1"
       },
       "refunds": [
        {
         "chainId": "solana",
         "recipient": "783EKLemCLdmbL4gTjCsyavN1A6RKNVvd2EyCDjBRojX",
         "currency": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
         "minimumAmount": "0",
         "deadline": 1797588331,
         "extraData": "0x"
        },
        {
         "chainId": "base",
         "recipient": "0x2a979c56030f7a9e443778bea292dd9f5f038ef8",
         "currency": "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
         "minimumAmount": "0",
         "deadline": 1797588331,
         "extraData": "0x0000000000000000000000000729e2a4716d9f7dd17858d5d504426d228697f7"
        }
       ]
      }
     ],
     "output": {
      "chainId": "base",
      "payments": [
       {
        "recipient": "0x2a979c56030f7a9e443778bea292dd9f5f038ef8",
        "currency": "0xb20000000000000000000078ee7ce2fe4908108c",
        "minimumAmount": "3894260",
        "expectedAmount": "3933597"
       }
      ],
      "calls": [],
      "deadline": 1797588331,
      "extraData": "0x0000000000000000000000000729e2a4716d9f7dd17858d5d504426d228697f7"
     },
     "fees": []
    },
    "paymentDetails": {
     "chainId": "solana",
     "depository": "99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2",
     "currency": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
     "amount": "5000000"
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
  ]
 }
};

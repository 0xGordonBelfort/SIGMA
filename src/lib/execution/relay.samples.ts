// What Relay answered on 2027-01-01 (POST /quote, without a key), for wallets made up for the
// question. For relay.check.ts: the calls of an order are cut short, and what nobody here reads
// is left out.

/** 16 CAKE on BNB for dollars on Solana, 0.5% of it for Sigma. */
export const SELL_CAKE = {
  "requestId": "0x1798831257458b53c892d92d9576c873045a8658f4f3556c9b3e87a5aedd063d",
  "steps": [
    {
      "id": "approve",
      "kind": "transaction",
      "requestId": "0x1798831257458b53c892d92d9576c873045a8658f4f3556c9b3e87a5aedd063d",
      "items": [
        {
          "status": "incomplete",
          "data": {
            "from": "0x96684646fa01e010e5eae274648ad337532240eb",
            "to": "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82",
            "data": "0x095ea7b30000000000000000000000005567954cd026cebfe486062cb75848e0f1c12e58000000000000000000000000000000000000000000000000de0b6b3a76400000",
            "value": "0",
            "chainId": 56,
            "gas": "60580",
            "maxFeePerGas": "50000000",
            "maxPriorityFeePerGas": "50000000"
          }
        }
      ]
    },
    {
      "id": "deposit",
      "kind": "transaction",
      "requestId": "0x1798831257458b53c892d92d9576c873045a8658f4f3556c9b3e87a5aedd063d",
      "items": [
        {
          "status": "incomplete",
          "data": {
            "from": "0x96684646fa01e010e5eae274648ad337532240eb",
            "to": "0x5567954cd026cebfe486062cb75848e0f1c12e58",
            "data": "0xf9e4bab400000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000140000000000000000000000000f70da97812cb96acdf810712aa562db8dfa3dbef000000000000000000000000f70da97812cb96acdf810712aa562db8dfa3dbef0000000000000000000000000000000000000000000000000000000000000c20",
            "value": "0",
            "chainId": 56,
            "gas": "612176",
            "maxFeePerGas": "50000000",
            "maxPriorityFeePerGas": "50000000"
          }
        }
      ]
    }
  ],
  "fees": {
    "app": {
      "currency": {
        "chainId": 56,
        "address": "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d",
        "symbol": "USDC",
        "decimals": 18
      },
      "amount": "117744600467265266",
      "amountUsd": "0.117719",
      "minimumAmount": "117744600467265266"
    }
  },
  "details": {
    "currencyIn": {
      "currency": {
        "chainId": 56,
        "address": "0x0e09fabb73bd3ade0a17ecc321fd13a19e81ce82",
        "symbol": "Cake",
        "decimals": 18
      },
      "amount": "16000000000000000000",
      "amountUsd": "23.578374",
      "minimumAmount": "16000000000000000000"
    },
    "currencyOut": {
      "currency": {
        "chainId": 792703809,
        "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "symbol": "USDC",
        "decimals": 6
      },
      "amount": "23290057",
      "amountUsd": "23.283978",
      "minimumAmount": "23057156"
    },
    "refundCurrency": {
      "currency": {
        "chainId": 56,
        "address": "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d",
        "symbol": "USDC",
        "decimals": 18
      },
      "amount": "23548920093453053398",
      "amountUsd": "23.543704",
      "minimumAmount": "23313430892518522864"
    },
    "timeEstimate": 1
  }
};

/** 500 CASHCAT on Robinhood for dollars on Solana, 0.5% of it for Sigma. */
export const SELL_CASHCAT = {
  "requestId": "0x1798831443367a24502791c910b9cfaedf02edef2e060c8e46d70e1bbd4e0c73",
  "steps": [
    {
      "id": "approve",
      "kind": "transaction",
      "requestId": "0x1798831443367a24502791c910b9cfaedf02edef2e060c8e46d70e1bbd4e0c73",
      "items": [
        {
          "status": "incomplete",
          "data": {
            "from": "0x4163711e22c1953a6501baaae990cee9e1cc3105",
            "to": "0x020bfc650a365f8bb26819deaabf3e21291018b4",
            "data": "0x095ea7b30000000000000000000000005567954cd026cebfe486062cb75848e0f1c12e5800000000000000000000000000000000000000000000001b1ae4d6e2ef500000",
            "value": "0",
            "chainId": 4663,
            "gas": "61838",
            "maxFeePerGas": "28022400",
            "maxPriorityFeePerGas": "0"
          }
        }
      ]
    },
    {
      "id": "deposit",
      "kind": "transaction",
      "requestId": "0x1798831443367a24502791c910b9cfaedf02edef2e060c8e46d70e1bbd4e0c73",
      "items": [
        {
          "status": "incomplete",
          "data": {
            "from": "0x4163711e22c1953a6501baaae990cee9e1cc3105",
            "to": "0x5567954cd026cebfe486062cb75848e0f1c12e58",
            "data": "0xf9e4bab400000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000140000000000000000000000000f70da97812cb96acdf810712aa562db8dfa3dbef000000000000000000000000f70da97812cb96acdf810712aa562db8dfa3dbef00000000000000000000000000000000000000000000000000000000000013e0",
            "value": "0",
            "chainId": 4663,
            "gas": "709148",
            "maxFeePerGas": "28022400",
            "maxPriorityFeePerGas": "0"
          }
        }
      ]
    }
  ],
  "fees": {
    "app": {
      "currency": {
        "chainId": 4663,
        "address": "0x5fc5360d0400a0fd4f2af552add042d716f1d168",
        "symbol": "USDG",
        "decimals": 6
      },
      "amount": "126088",
      "amountUsd": "0.126081",
      "minimumAmount": "126088"
    }
  },
  "details": {
    "currencyIn": {
      "currency": {
        "chainId": 4663,
        "address": "0x020bfc650a365f8bb26819deaabf3e21291018b4",
        "symbol": "CASHCAT",
        "decimals": 18
      },
      "amount": "500000000000000000000",
      "amountUsd": "25.241092",
      "minimumAmount": "500000000000000000000"
    },
    "currencyOut": {
      "currency": {
        "chainId": 792703809,
        "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "symbol": "USDC",
        "decimals": 6
      },
      "amount": "24967864",
      "amountUsd": "24.962121",
      "minimumAmount": "24718186"
    },
    "refundCurrency": {
      "currency": {
        "chainId": 4663,
        "address": "0x5fc5360d0400a0fd4f2af552add042d716f1d168",
        "symbol": "USDG",
        "decimals": 6
      },
      "amount": "25217781",
      "amountUsd": "25.216318",
      "minimumAmount": "24965603"
    },
    "timeEstimate": 1
  }
};

/** $25 on Solana for CASHCAT on Robinhood, with ten cents of that network's own coin. */
export const BUY_CASHCAT = {
  "requestId": "0x1798864706a56535f46dc34211c79483d7b108e7ea151c57f59818dea4854666",
  "steps": [
    {
      "id": "deposit",
      "kind": "transaction",
      "requestId": "0x1798864706a56535f46dc34211c79483d7b108e7ea151c57f59818dea4854666",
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
                    "pubkey": "Y9KLSuKbi7gj6jkiGqM8qqGNw2HkECcevrzeGQwwAWS",
                    "isSigner": true,
                    "isWritable": true
                  },
                  {
                    "pubkey": "Y9KLSuKbi7gj6jkiGqM8qqGNw2HkECcevrzeGQwwAWS",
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
                    "pubkey": "7qCU7br9Fi3Prm7DqZZvaj7peGfLpLpw5EFD8yDNKMTi",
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
                "data": "0b9c60da27a3b41340787d0100000000642573c1b4f732dc776b8a1c7472dbeff6c9cf31d8630ab927a6a0f54dee05af"
              }
            ],
            "addressLookupTableAddresses": [
              "Hm9fUgcn7qwDaiNTFiGh6pNtVATgnaRcmK6Bbx6EMZfP"
            ]
          }
        }
      ]
    }
  ],
  "fees": {
    "app": {
      "currency": {
        "chainId": 792703809,
        "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "symbol": "USDC",
        "decimals": 6
      },
      "amount": "0",
      "amountUsd": "0",
      "minimumAmount": "0"
    }
  },
  "details": {
    "currencyIn": {
      "currency": {
        "chainId": 792703809,
        "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "symbol": "USDC",
        "decimals": 6
      },
      "amount": "25000000",
      "amountUsd": "24.994750",
      "minimumAmount": "25000000"
    },
    "currencyOut": {
      "currency": {
        "chainId": 4663,
        "address": "0x020bfc650a365f8bb26819deaabf3e21291018b4",
        "symbol": "CASHCAT",
        "decimals": 18
      },
      "amount": "527955534171696342566",
      "amountUsd": "24.732078",
      "minimumAmount": "522675978829979379140"
    },
    "refundCurrency": {
      "currency": {
        "chainId": 792703809,
        "address": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "symbol": "USDC",
        "decimals": 6
      },
      "amount": "25000000",
      "amountUsd": "24.994750",
      "minimumAmount": "25000000"
    },
    "currencyGasTopup": {
      "currency": {
        "chainId": 4663,
        "address": "0x0000000000000000000000000000000000000000",
        "symbol": "ETH",
        "decimals": 18
      },
      "amount": "65173545390809",
      "amountUsd": "0.099997",
      "minimumAmount": "65173545390809"
    },
    "timeEstimate": 1
  }
};

# Pre-mainnet decisions — 2026-11-06

These are the founder's decisions on the 2026-11-06 Robinhood-vs-Solana audit, written down so they are not re-litigated. The audit was a read-only audit of origin/main 6b0457ce. Each item number is the founder's own numbering.

## Decided

- **6 · Creator buy on a delayed launch (both chains).**
  - The rule is about transaction shape. A buy is allowed during the delay only if two things hold:
    - it is the instruction immediately after `create_launch_split_v3`, in the same transaction;
    - its signer is the market's creator.
  - Every other buy during the delay returns `TradingNotOpen`, whoever signs it. That includes a separate transaction from the creator.
  - Nothing trades, charts or shows until the delay expires.
  - EVM's `launchAndBuySplit` (the `atCreate` buy) already behaves this way. Only its comments need fixing.
  - Solana needs a program change, and tests for both paths.
- **3 · EVM end-to-end cycle.** It runs on an Anvil fork of Robinhood testnet, using the current main contracts and funded accounts that we control. No real testnet ETH is used. The stages are launch, buy, sell and graduate.
- **10 · Solana end-to-end cycle.** It runs on a local `solana-test-validator`, using the current programs and whatever graduation threshold the test needs. It does not use DevNet config changes or the DevNet faucet. The stages are launch, sellout, migrate to the DEX, swap and claim.
- **9 · Mainnet shared lookup table.** Write the creation script with the mainnet values, and dry-run everything that can be checked without a live program. Create the table right after the mainnet deploy lands, and only with the founder's go-ahead at that point. Until then, do not touch real SOL or the mainnet keys.
- **15 · EVM's Sigma fee is 40 bps, by design.** Leave it there and do not match Solana's 60.
  - EVM splits the trade fee 70 creator / 20 LP / 40 Sigma.
  - Solana splits it 50 creator / 20 LP / 60 Sigma.
  - Both total 130 bps.
- **20 · Marketing stays Solana-only for now.**
  - The pre-launch marketing mechanic (the airdrop allocation, its window and threshold, the burn, and the paper-hands tax) is not ported to EVM.
  - EVM keeps its trading-delay timer either way. `MAX_LAUNCH_DELAY` is 24 h, and it gates `_buy` and `sell`.
- **4 · EVM custom pairs.** Build per-token curve contracts the way Pons does: a factory deploys a fresh, small curve for each token. That way an ERC-20 quote fits without running into the 24,576 B EIP-170 cap. The current single curve has 1,996 B of headroom.

## Flagged for later

- **19 · Upgrade authorities are single hot keys.** Each Solana program's upgrade authority is one keypair on one machine, as read on devnet 2026-11-06:
  - launchpad: `78YMDp…` (`sigma-launchpad-keeper.json`)
  - DEX: `ECPSLx…` (`sigma-dex-keeper.json`)
  - sigma_gold and the escrows: the deploy wallet `2hBKiR6R…`

  **Before mainnet, plan a migration to a multisig** (for example, Squads) for every mainnet program's upgrade authority, and for the launchpad's `Config.authority`. `scripts/mainnet-deploy.sh` currently sets `--upgrade-authority "$PAYER"`, which makes the upgrade authority a single key.
- **18 · MarketingAuthority account on DevNet.** The marketing-authority singleton (`["marketing_authority"]` on the launchpad) does not exist on devnet, so the backend cannot publish snapshots.
  - Creating it means sending `set_marketing_authority`, signed by `Config.authority`, which is the deploy wallet.
  - First decide which key becomes the marketing authority. The backend reads it as `MARKETING_AUTHORITY_SECRET_KEY`.
  - **Decided and done 2026-11-07:** a fresh dedicated devnet key, like the zerocap crank — `6ByQd7Uc4TUb2oRqW5vA58WtwDyuzgxFK95ALv5k2Jwx`, kept at `~/.sigma-keys/marketing-authority-devnet.json` (mirrored to the private Desktop folder, never in git), funded 1 SOL (it pays every publish and settle; nothing alerts on a low balance yet). Sent by `scripts/set-marketing-authority.ts` signed by the deploy wallet: slot 519865560, sig `2MVY74tqAN7gT4oRq3NrCaVmxAkhBukdz7TcucAbkAxevVcAQRysrSo4UYryYysAKzuoTei3sTbZdya36nvT4Hpn`. `MARKETING_AUTHORITY_SECRET_KEY` is set in the local `.env.local` as a path; **Vercel sigma-beta still lacks it** (founder's write — a secret). Rotation stays coupled (`publish_marketing_snapshot` has `has_one = authority`). Mainnet gets its own key and its own send by the mainnet `Config.authority`.

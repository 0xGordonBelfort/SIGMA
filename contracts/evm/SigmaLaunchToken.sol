// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title SigmaLaunchToken
/// @notice The ERC-20 minted by a Sigma launch on an EVM chain (Robinhood Chain,
///         id 4663). Mirrors what `create_launch` does on Solana:
///         programs/sigma-launchpad/src/lib.rs:132-156 mints TOTAL_SUPPLY into
///         the vault and then `set_authority(MintTokens, None)` to revoke mint
///         authority forever.
///
/// @dev    THE REVOCATION IS STRUCTURAL, NOT A CALL. On Solana the supply is
///         minted and the authority is then revoked in a second CPI, which
///         leaves a window of exactly one instruction. Here there is no window
///         and no `mint` function to revoke: the entire supply is minted in the
///         constructor to the launchpad and no minting entrypoint exists in the
///         bytecode. A later "just add a mint for X" is a redeploy, not an
///         upgrade — which is the property the Solana revoke is buying.
///
///         Decimals are 18, not Solana's 6 (constants.rs:12). That is a
///         denomination change only: every curve constant in SigmaBondingCurve
///         is scaled by the same 1e18 factor, so the token-side ratios that
///         define the curve are bit-for-bit the same. See the CURVE SHAPE note
///         in SigmaBondingCurve.sol.
contract SigmaLaunchToken is ERC20 {
    /// @notice The launchpad that created this token and holds the curve supply.
    address public immutable launchpad;

    /// @notice The wallet that created the launch. Recorded for provenance and
    ///         for the creator-fee routing; it holds NO privileges here — it
    ///         cannot mint, pause, blacklist or move anyone's balance.
    address public immutable creator;

    /// @param launchpad_ The venue that holds the curve supply. An ARGUMENT
    ///        since the per-token split: a SigmaMarket has the token deployed by
    ///        SigmaLaunchTokenFactory (so the token's creation code does not
    ///        ride in every market's), and the venue is the factory's caller,
    ///        not this constructor's. The shared curve passes address(this).
    constructor(
        string memory name_,
        string memory symbol_,
        uint256 totalSupply_,
        address creator_,
        address launchpad_
    ) ERC20(name_, symbol_) {
        // A zero launchpad is refused by _mint itself (ERC20InvalidReceiver).
        launchpad = launchpad_;
        creator = creator_;
        // Entire supply to the launchpad, which is the curve's vault. There is
        // no other mint anywhere in this contract.
        _mint(launchpad_, totalSupply_);
    }
}

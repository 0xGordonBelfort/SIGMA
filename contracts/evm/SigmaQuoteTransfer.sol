// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title SigmaQuoteTransfer
/// @notice Moves the QUOTE asset into and out of a venue. One place, so the
///         curve, every per-token market and the factory move value the same
///         way. The only branch is `quote == address(0)` (native ETH).
///
/// ── THE ERC-20 RULES ──
/// · `pullExact` measures the venue's OWN balance around a transfer it makes
///   itself and requires the delta to equal the amount asked for. A
///   fee-on-transfer (or any short-delivering) quote reverts here, on chain,
///   whatever the registry's vetting missed. Because only the delta around
///   this one transfer is compared, a balance already sitting in the venue
///   (a donation to a predicted address, say) is never compared against and
///   never credited: it can neither grief a launch nor be claimed by a buyer.
/// · Non-standard ERC-20s (no return value) are accepted through SafeERC20;
///   a `false` return reverts.
/// · Every caller runs these inside its own reentrancy lock.
///
/// Payouts are PULL everywhere a third party is owed (`claimable`); `push` is
/// only ever called to pay the caller of the current transaction, a pool being
/// seeded, or a claimant withdrawing their own balance.
library SigmaQuoteTransfer {
    using SafeERC20 for IERC20;

    error TransferFailed();
    /// @notice The quote delivered a different amount than was transferred
    ///         (fee-on-transfer, rebasing on transfer, or a hook that moved
    ///         balance). Such a quote cannot trade on Sigma.
    error QuoteDeliveryMismatch();

    function sendNative(address to, uint256 amount) internal {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Pay `amount` of `quote` (native when zero) to `to`.
    function push(address quote, address to, uint256 amount) internal {
        if (quote == address(0)) sendNative(to, amount);
        else IERC20(quote).safeTransfer(to, amount);
    }

    /// @notice Pull exactly `amount` of the ERC-20 `quote` from `from` into
    ///         this contract, or revert. Never called for native ETH.
    function pullExact(address quote, address from, uint256 amount) internal {
        uint256 before = IERC20(quote).balanceOf(address(this));
        IERC20(quote).safeTransferFrom(from, address(this), amount);
        if (IERC20(quote).balanceOf(address(this)) - before != amount) revert QuoteDeliveryMismatch();
    }
}

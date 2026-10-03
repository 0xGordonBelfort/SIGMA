// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaGoldToken} from "./SigmaGoldToken.sol";

/// @title SigmaGoldFactory
/// @notice Deploys Gold tokens on behalf of the bonding curve.
///
/// ── WHY THIS EXISTS AT ALL ──
/// The same reason SigmaBigRedFactory does. `new SigmaGoldToken(...)` inside
/// SigmaBondingCurve would embed the token's whole creation bytecode — an
/// OpenZeppelin ERC-20 plus the reflection accumulator — in the contract every
/// trade touches. The curve already carries SigmaLaunchToken's bytecode for the
/// plain path; a second token's would push it toward the 24 KB limit for a
/// feature most launches do not pick. So the bytecode lives here and the curve
/// holds one address.
///
/// ── THE VENUE IS WHOEVER CALLS, NOT AN ARGUMENT ──
/// `msg.sender` becomes the token's `launchpad`: the address that receives the
/// supply, is excluded from reflections, and alone may introduce the pool. The
/// curve is the only caller that matters, and because the venue is taken from
/// the call rather than typed, no caller can create a Gold token whose supply
/// lands somewhere other than with itself.
///
/// ── IT HAS NO PRIVILEGES ──
/// It only deploys. It cannot move the hour, cannot touch the pot, and is not
/// referenced again after creation — the token's `creator` is the address the
/// curve passes through, not this factory and not its deployer.
contract SigmaGoldFactory {
    event GoldTokenCreated(
        address indexed token, address indexed creator, address indexed launchpad, uint8 hourUtc
    );

    function create(
        string calldata name_,
        string calldata symbol_,
        uint256 totalSupply_,
        address creator,
        uint8 hourUtc
    ) external returns (address token) {
        token = address(new SigmaGoldToken(name_, symbol_, totalSupply_, creator, hourUtc, msg.sender));
        emit GoldTokenCreated(token, creator, msg.sender, hourUtc);
    }
}

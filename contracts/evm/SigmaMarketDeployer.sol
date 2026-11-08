// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaMarket} from "./SigmaMarket.sol";

/// @title SigmaMarketDeployer
/// @notice Holds SigmaMarket's creation code and deploys one market per launch
///         with CREATE2. Created by SigmaLaunchFactory's own constructor, so
///         `factory` is that factory and nothing else can deploy through it.
///
/// ── WHY A SEPARATE CONTRACT ──
/// A contract that embeds another's creation code with `new` carries that code
/// in its RUNTIME. SigmaMarket's creation code (the market, plus the
/// SigmaLaunchToken it deploys) is most of a 24,576-byte runtime on its own, so
/// the factory's admin, timelock and registry cannot share a runtime with it.
/// This contract is the one place that code lives; the factory's runtime only
/// calls it. The Pons LaunchDeployer is the same shape.
///
/// ⚠️ THIS IS THE BINDING SIZE LIMIT OF THE WHOLE DESIGN: its runtime is
/// SigmaMarket's creation code plus a few hundred bytes. scripts/evm/
/// verify-market-sizes.mjs measures it on every build.
contract SigmaMarketDeployer {
    error NotFactory();

    address public immutable factory;

    constructor() {
        factory = msg.sender;
    }

    /// @notice Deploy a market. Factory-only; the factory names the salt
    ///         (keccak(creator, per-creator nonce)) and has validated `init`.
    function deploy(bytes32 salt, SigmaMarket.Init calldata init) external returns (address market) {
        if (msg.sender != factory) revert NotFactory();
        market = address(new SigmaMarket{salt: salt}(init));
    }
}

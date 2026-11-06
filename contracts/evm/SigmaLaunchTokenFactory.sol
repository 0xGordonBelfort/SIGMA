// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaLaunchToken} from "./SigmaLaunchToken.sol";

/// @title SigmaLaunchTokenFactory
/// @notice Deploys the plain SigmaLaunchToken for a SigmaMarket, with the
///         CALLER (the market) as its launchpad, so the whole fixed supply is
///         minted to the market. The same shape as SigmaGoldFactory and
///         SigmaBagworkFactory, and for the same reason: a market's creation
///         code is what SigmaMarketDeployer carries in its runtime, and the
///         token's 2.9 KB of creation code must not be part of it.
///
/// It has no privileges: it only deploys, and is not referenced again.
contract SigmaLaunchTokenFactory {
    event LaunchTokenCreated(address indexed token, address indexed creator, address indexed launchpad);

    function create(string calldata name_, string calldata symbol_, uint256 totalSupply_, address creator)
        external
        returns (address token)
    {
        token = address(new SigmaLaunchToken(name_, symbol_, totalSupply_, creator, msg.sender));
        emit LaunchTokenCreated(token, creator, msg.sender);
    }
}

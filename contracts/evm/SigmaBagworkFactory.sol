// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaBagworkToken} from "./SigmaBagworkToken.sol";

/// @title SigmaBagworkFactory
/// @notice Deploys a SigmaBagworkToken. That is all it does.
///
/// ── WHY A FACTORY ──
/// The same reason SigmaBigRedFactory exists: `new SigmaBagworkToken(...)`
/// inlined into SigmaBondingCurve would embed the token's whole creation
/// bytecode in the contract every trade touches, and the token is large — it
/// is an ERC-20 plus the accumulator, the throttle and the floor's price read.
/// The curve calls `create` and keeps its own size.
///
/// ── IT HAS NO PRIVILEGES ──
/// Anyone may call it and will get a token minted to themselves that no market
/// knows about — harmless, and exactly how SigmaPoolFactory is open. The curve
/// is the only caller that also registers a market, and it checks that the
/// whole supply landed with it before doing so.
contract SigmaBagworkFactory {
    event BagworkTokenCreated(
        address indexed token, address indexed launchpad, address indexed creator, uint16 taxBps
    );

    function create(
        string calldata name,
        string calldata symbol,
        uint256 totalSupply,
        address creator,
        uint16 taxBps
    ) external returns (address token) {
        // `msg.sender` — the curve — is the venue the token answers to: the
        // supply is minted there, it is counterparty #1, and it alone may
        // introduce the pool and the Big Red vault.
        token = address(new SigmaBagworkToken(name, symbol, totalSupply, creator, taxBps, msg.sender));
        emit BagworkTokenCreated(token, msg.sender, creator, taxBps);
    }
}

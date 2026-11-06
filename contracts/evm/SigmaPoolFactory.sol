// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaPool} from "./SigmaPool.sol";

/// @title SigmaPoolFactory
/// @notice Deploys a SigmaPool. That is all it does.
///
/// ── WHY IT EXISTS ──
/// `migrate(token, pool)` is authority-only, deliberately: making it automatic
/// means giving a hot key standing authority to migrate any market, and that
/// trade-off is the founder's. The gap is not the gating — it is that there was
/// NO other exit. If the authority key is lost, rotated to a wrong address, or
/// simply stops being operated, `lpReservedQuote` — the entire raise plus the
/// accrued LP leg, the largest bucket in the system — becomes unreachable by
/// every function in the contract, with `lpReservedTokens` stranded beside it.
/// `sweepStalledReserve` explicitly refuses graduated markets, `buy`/`sell`
/// revert NotActive, and there is no proxy, so no rescue could be added later.
/// An asset whose only exit depends on one key being alive is the shape the
/// standing rule forbids.
///
/// ── WHY A FACTORY RATHER THAN AN ADDRESS ARGUMENT ──
/// The fallback has to be permissionless, and a permissionless migrate that
/// ACCEPTS a pool address is strictly worse than no fallback: anyone could
/// deploy a pool whose `token()` and `launchpad()` match, or a contract that
/// merely answers those getters correctly, and the entire raise would move
/// there. Checking creator() and treasury() too does not close it — a fake can
/// answer any getter.
///
/// The Anchor program does not have this problem because its pool is a PDA
/// derived from the mint: a wrong destination is not expressible. Deploying the
/// pool here is the EVM equivalent — the fallback takes no address at all, so
/// there is nothing to substitute.
///
/// ── IT HAS NO PRIVILEGES ──
/// It only deploys. It cannot seed a pool, cannot move funds, and is not
/// referenced again afterwards.
contract SigmaPoolFactory {
    event PoolCreated(address indexed pool, address indexed token, address indexed launchpad);

    /// @notice A native-ETH pool (the shared curve's call, and a native
    ///         SigmaMarket's). Unchanged selector.
    function create(
        address launchpad,
        address token,
        address creator,
        address treasury
    ) external returns (address pool) {
        pool = address(new SigmaPool(launchpad, token, creator, treasury, address(0)));
        emit PoolCreated(pool, token, launchpad);
    }

    /// @notice A pool quoted in the ERC-20 `quote` (an ERC-20 SigmaMarket's
    ///         migration). `quote == address(0)` is the native pool.
    function createWithQuote(
        address launchpad,
        address token,
        address creator,
        address treasury,
        address quote
    ) external returns (address pool) {
        pool = address(new SigmaPool(launchpad, token, creator, treasury, quote));
        emit PoolCreated(pool, token, launchpad);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaBigRed} from "./SigmaBigRed.sol";

/// @title SigmaBigRedFactory
/// @notice Deploys Big Red vaults on behalf of the bonding curve.
///
/// ── WHY THIS EXISTS AT ALL ──
/// The vault has to be created in the SAME transaction as the market: the only
/// caller is a browser flow with one embedded wallet, so there is no step at
/// which a creator could deploy a vault separately and pass its address in.
/// Taking a pre-deployed address is what left the feature unreachable — every
/// EVM market was created with address(0).
///
/// But `new SigmaBigRed(...)` inside SigmaBondingCurve embeds the vault's whole
/// creation bytecode in the curve, which took it from 10.86 KB to 16.38 KB.
/// The curve is the contract every trade touches and it is meant to stay lean,
/// so the bytecode lives here instead and the curve holds one address.
///
/// ── IT HAS NO PRIVILEGES ──
/// It only deploys. It cannot fire a vault, cannot move funds, and is not
/// referenced again after creation — the vault's `creator` is the address the
/// curve passes through, not this factory and not its deployer.
contract SigmaBigRedFactory {
    event VaultCreated(address indexed vault, address indexed creator, address indexed token);

    function create(
        address creator,
        address token,
        address curve,
        uint16 buybackBps,
        uint256 autoTriggerMarketCap
    ) external returns (address vault) {
        vault = address(new SigmaBigRed(creator, token, curve, buybackBps, autoTriggerMarketCap));
        emit VaultCreated(vault, creator, token);
    }
}

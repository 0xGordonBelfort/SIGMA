// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title SigmaCreate2Factory
/// @notice Deploys contracts at addresses derived from a salt, so an address can
///         be MINED before it exists. That is all it does.
///
/// ── WHY IT EXISTS ──
/// Every EVM deploy in this repo is plain CREATE: scripts/evm/deploy-launchpad.ts
/// calls `deployContract`, whose address is keccak256(rlp([deployer, nonce]))[12:].
/// Both inputs are fixed in practice — the deployer is the funded key, the nonce
/// is whatever that key has already sent — so there is nothing to search over and
/// no address can be chosen. CREATE2 introduces the free parameter:
///
///     address = keccak256(0xff ++ factory ++ salt ++ keccak256(initCode))[12:]
///
/// Mining means searching `salt`. Tracked as F219.
///
/// ── WHAT THIS IS FOR, AND WHAT IT MUST NOT BE USED FOR ──
/// The SINGLETONS — SigmaBondingCurve, SigmaPoolFactory, SigmaBigRedFactory —
/// have no on-chain deployer, so they need an external factory, which is this.
///
/// ⚠️ PER-LAUNCH CONTRACTS MUST NOT COME THROUGH HERE. A contract deployed by a
/// factory sees the FACTORY as `msg.sender`. SigmaLaunchToken's constructor does
/// `launchpad = msg.sender` and `_mint(msg.sender, totalSupply_)` — through this
/// factory that mints the entire supply to this contract and records this contract
/// as the launchpad, with no mint entrypoint and no owner to undo it. The same
/// applies to SigmaPool and SigmaBigRed, whose deployers pass themselves.
///
/// Those contracts mine with `new C{salt: s}(args)` inside their EXISTING deployer
/// instead. That is also CREATE2 — with the deploying contract as the factory — so
/// the address is equally minable and `msg.sender` is preserved. The constraint is
/// asserted, not just written down: see `test_ConstructorSeesFactoryNotCaller`.
///
/// ── IT HAS NO PRIVILEGES AND HOLDS NOTHING ──
/// No owner, no state, not payable, no way to move a token or call into a
/// deployed contract afterwards. Permissionless on purpose: the address depends
/// on `keccak256(initCode)`, so a stranger using our salt with DIFFERENT code
/// lands on a different address and cannot occupy ours. Using our salt with our
/// exact code lands on our address with our exact bytecode, which is the outcome
/// we wanted — so there is nothing to grief and nothing to gate.
contract SigmaCreate2Factory {
    /// @notice Emitted once per successful deployment.
    event Deployed(address indexed deployed, bytes32 indexed salt, bytes32 initCodeHash);

    /// @notice The CREATE2 opcode returned the zero address: either the address is
    ///         already occupied, or the constructor reverted. Raised rather than
    ///         returned, because a factory that returns address(0) lets a deploy
    ///         script record a success and carry on.
    error DeploymentFailed();

    /// @notice Empty init code deploys an empty contract at a real address and
    ///         burns the salt. Refused instead.
    error EmptyInitCode();

    /// @notice Deploy `initCode` at the address `computeAddress` predicts for `salt`.
    /// @dev    Not payable. No constructor in this repo takes value, and a payable
    ///         factory would need to decide what happens to a stuck balance.
    /// @return deployed The address, guaranteed non-zero or the call reverts.
    function create2(bytes32 salt, bytes calldata initCode)
        external
        returns (address deployed)
    {
        if (initCode.length == 0) revert EmptyInitCode();
        bytes memory code = initCode;
        assembly {
            // create2(value, offset, length, salt) — `code` is a memory bytes, so
            // the payload starts one word in and its length is the first word.
            deployed := create2(0, add(code, 0x20), mload(code), salt)
        }
        if (deployed == address(0)) revert DeploymentFailed();
        emit Deployed(deployed, salt, keccak256(initCode));
    }

    /// @notice The address `create2` would deploy `initCode` to for `salt`.
    /// @dev    This is the function a mined salt is verified against before any
    ///         real deploy. The miner searches offline with its own keccak, so the
    ///         whole value of its output rests on the two formulas agreeing; a
    ///         one-byte divergence yields a beautiful address and a deploy that
    ///         lands elsewhere, with the constructor already run.
    function computeAddress(bytes32 salt, bytes memory initCode)
        public
        view
        returns (address)
    {
        return computeAddressFromHash(salt, keccak256(initCode));
    }

    /// @notice Same prediction, taking the init-code hash directly.
    /// @dev    What a miner calls: hash the init code once, then vary the salt.
    ///         Kept as a separate function rather than an internal helper so the
    ///         miner can verify against the exact code path, and so the two
    ///         overloads can be asserted equal.
    function computeAddressFromHash(bytes32 salt, bytes32 initCodeHash)
        public
        view
        returns (address)
    {
        return address(
            uint160(
                uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, initCodeHash)))
            )
        );
    }
}

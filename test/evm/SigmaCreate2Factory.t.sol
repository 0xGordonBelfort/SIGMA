// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaCreate2Factory} from "../../contracts/evm/SigmaCreate2Factory.sol";

/// The prerequisite for address mining: a factory whose PREDICTION of a
/// CREATE2 address is byte-for-byte the address it then deploys to.
///
/// ── WHY THE PREDICTION IS THE THING UNDER TEST ──
/// A salt miner searches offline. It never deploys, it only hashes, so the
/// entire value of a mined salt rests on the miner's formula agreeing with the
/// chain's. If they disagree by one byte — a wrong 0xff prefix, the deployer
/// and salt transposed, hashing initCode twice — the miner still reports a
/// beautiful vanity address and the deploy lands somewhere else entirely, with
/// the salt already spent and the constructor already run. That failure is
/// unrecoverable and silent up to the moment of deployment, which is exactly
/// the kind this suite exists to make loud and early.
///
/// So: mine nothing here. Assert the identity `computeAddress(salt, initCode)
/// == address(create2(salt, initCode))` across several salts, which is the
/// invariant a miner's output is verified against before any real deploy.
contract SigmaCreate2FactoryTest is Test {
    SigmaCreate2Factory internal factory;

    function setUp() public {
        factory = new SigmaCreate2Factory();
    }

    /// A deployable nothing. Its constructor records who deployed it, which is
    /// the subject of `test_ConstructorSeesFactoryNotCaller` below.
    function _probeInitCode() internal pure returns (bytes memory) {
        return type(SenderProbe).creationCode;
    }

    function test_PredictionMatchesDeployment() public {
        bytes memory initCode = _probeInitCode();
        bytes32 salt = keccak256("sigma.create2.one");

        address predicted = factory.computeAddress(salt, initCode);
        address deployed = factory.create2(salt, initCode);

        assertEq(
            deployed,
            predicted,
            "computeAddress disagreed with the address create2 actually produced; a mined salt would deploy to the wrong address"
        );
    }

    /// One salt proves the formula is not obviously wrong. Several prove it is
    /// not accidentally right — a formula that ignored `salt` entirely would
    /// pass the single-salt case and fail here.
    function test_PredictionMatchesAcrossSalts() public {
        bytes memory initCode = _probeInitCode();
        address previous = address(0);
        for (uint256 i = 0; i < 8; i++) {
            bytes32 salt = keccak256(abi.encodePacked("sigma.create2.", i));
            address predicted = factory.computeAddress(salt, initCode);
            address deployed = factory.create2(salt, initCode);
            assertEq(deployed, predicted, "prediction diverged for a later salt");
            assertTrue(deployed != previous, "two different salts produced the same address");
            previous = deployed;
        }
    }

    /// The hash-taking overload is what a miner actually calls, because it
    /// hashes the init code once and then searches salts. It must agree with the
    /// bytes-taking one or the miner and the verifier are using two formulas.
    function test_HashOverloadAgreesWithBytesOverload() public view {
        bytes memory initCode = _probeInitCode();
        bytes32 salt = keccak256("sigma.create2.hash-overload");
        assertEq(
            factory.computeAddressFromHash(salt, keccak256(initCode)),
            factory.computeAddress(salt, initCode),
            "the two computeAddress overloads disagree"
        );
    }

    /// ⚠️ THE REASON SigmaLaunchToken MUST NOT BE DEPLOYED THROUGH THIS FACTORY.
    /// A contract deployed by a factory sees the FACTORY as msg.sender, not the
    /// EOA that called the factory. SigmaLaunchToken's constructor does
    /// `launchpad = msg.sender` and `_mint(msg.sender, totalSupply_)`, so routing
    /// it through here would hand the entire supply to this factory and record
    /// the factory as the launchpad — unrecoverably, since the token has no mint
    /// entrypoint and no owner.
    ///
    /// Per-launch contracts therefore mine via `new C{salt: s}(...)` inside their
    /// existing deployer, which is CREATE2 with the DEPLOYER as the factory and
    /// so preserves msg.sender. This factory is for the singletons only — the
    /// curve and the two existing factories — which nothing on-chain deploys.
    ///
    /// Asserted rather than commented, so the constraint survives someone
    /// deciding the factory looks like a convenient way to deploy a token.
    function test_ConstructorSeesFactoryNotCaller() public {
        address deployed = factory.create2(keccak256("sigma.create2.sender"), _probeInitCode());
        assertEq(
            SenderProbe(deployed).recordedSender(),
            address(factory),
            "a contract deployed via the factory must see the FACTORY as msg.sender"
        );
        assertTrue(
            SenderProbe(deployed).recordedSender() != address(this),
            "msg.sender must NOT be the caller of the factory"
        );
    }

    /// Redeploying the same initCode with the same salt hits an existing
    /// address. CREATE2 returns address(0) rather than reverting, so the factory
    /// has to notice; a factory that returns 0 silently would let a deploy script
    /// record a success and move on.
    function test_RevertsOnRepeatedSalt() public {
        bytes memory initCode = _probeInitCode();
        bytes32 salt = keccak256("sigma.create2.collision");
        factory.create2(salt, initCode);
        vm.expectRevert(SigmaCreate2Factory.DeploymentFailed.selector);
        factory.create2(salt, initCode);
    }

    /// ⚠️ CROSS-IMPLEMENTATION PIN: A MINER'S OWN FORMULA CONFIRMING ITSELF PROVES
    ///    NOTHING. scripts/evm/mine-create2-salt.ts searches offline with Node's
    /// keccak and cross-checks each hit against viem's getCreate2Address. This
    /// pins one of its winning vectors so SOLIDITY's keccak agrees too — three
    /// independent implementations of
    ///     keccak256(0xff ++ factory ++ salt ++ keccak256(initCode))[12:]
    /// or the salt is not trusted. If this test ever fails, the miner's output
    /// must not be deployed: one of the three packings has drifted.
    ///
    /// Vector produced by:
    ///   tsx scripts/evm/mine-create2-salt.ts \
    ///     --factory=0x4e59b44847b379578588920cA78FbF26c0B4956C \
    ///     --init-code-hash=0x1f5d…8291 --suffix=07f
    /// found after 1,538 attempts. The factory here is Arachnid's canonical
    /// deterministic-deployment-proxy address, used as a realistic constant — it
    /// is NOT asserted to be deployed on Robinhood Chain (4663); F219 records that
    /// as a thing to confirm before relying on it.
    function test_MinedVectorMatchesSolidityKeccak() public pure {
        address minedFactory = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
        bytes32 salt = 0x0000000000000000000000000000000000000000000000000000000000000601;
        bytes32 initCodeHash =
            0x1f5d1b2b0b1c0e9f8a7d6c5b4a39281706f5e4d3c2b1a0918273645564738291;
        address expected = 0xF81490495772E4cdabC0B8A47Fab318241Bfe07F;

        address computed = address(
            uint160(
                uint256(
                    keccak256(abi.encodePacked(bytes1(0xff), minedFactory, salt, initCodeHash))
                )
            )
        );
        assertEq(computed, expected, "Solidity keccak disagrees with the TS miner on a mined vector");
        // And the motif actually landed, or the vector proves the formula without
        // proving the miner searched for anything.
        assertEq(uint8(uint160(expected)) & 0xff, 0x7f, "the mined address does not end in 07f");
    }

    function test_RevertsOnEmptyInitCode() public {
        vm.expectRevert(SigmaCreate2Factory.EmptyInitCode.selector);
        factory.create2(keccak256("sigma.create2.empty"), "");
    }
}

/// Records its deployer. Nothing else.
contract SenderProbe {
    address public immutable recordedSender;

    constructor() {
        recordedSender = msg.sender;
    }
}

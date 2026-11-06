// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// The interfaces a launch venue needs from its siblings — the Big Red, pool,
/// Gold and Bagwork factories and the tokens they deploy. Moved out of
/// SigmaBondingCurve.sol unchanged when SigmaMarket became a second venue that
/// needs the same ones: compile.mjs refuses two declarations of one name, and
/// one declaration is how the two venues stay on one ABI for each sibling.

/// The graduation target. Only `seed()` is needed here; the pool is deployed
/// and owned separately, and the launchpad deliberately knows nothing else
/// about it.
/// Deploys Big Red vaults. Kept behind an interface so the vault's creation
/// bytecode is NOT embedded here — inlining `new SigmaBigRed(...)` took this
/// contract from 10.86 KB to 16.38 KB, and the curve is the thing every trade
/// touches.
interface ISigmaBigRedFactory {
    function create(
        address creator,
        address token,
        address curve,
        uint16 buybackBps,
        uint256 autoTriggerMarketCap
    ) external returns (address);
    /// The vault quoted in an ERC-20 (Stage 4). `quote == address(0)` is native.
    function createWithQuote(
        address creator,
        address token,
        address curve,
        uint16 buybackBps,
        uint256 autoTriggerMarketCap,
        address quote
    ) external returns (address);
}

interface ISigmaPoolFactory {
    function create(address launchpad, address token, address creator, address treasury)
        external
        returns (address);
    /// The pool quoted in an ERC-20 (Stage 4). `quote == address(0)` is native.
    function createWithQuote(address launchpad, address token, address creator, address treasury, address quote)
        external
        returns (address);
}

interface ISigmaPool {
    function seed(uint256 expectedQuote, uint256 expectedTokens, address creatorLegRecipient) external;
    function setTreasury(address treasury) external;
    /// Read back to PROVE the seed took. See the note in migrate().
    function seeded() external view returns (bool);
    /// Gold only (a launch with a holders share): tells the pool which token
    /// its holders share is credited to and whose hour waives it.
    /// Launchpad-only, pre-seed, one-shot.
    function setGoldToken(address token) external;
}

/// Deploys Gold tokens — the ERC-20 that reflects the creator leg to its own
/// holders. Behind an interface for the same reason the Big Red factory is:
/// an OpenZeppelin ERC-20 plus an accumulator is creation bytecode that must
/// not ride inside the contract every trade touches.
interface ISigmaGoldFactory {
    function create(
        string calldata name_,
        string calldata symbol_,
        uint256 totalSupply_,
        address creator,
        uint8 hourUtc
    ) external returns (address);
}

/// What the curve needs from a Gold token it created: the hour rule on every
/// trade, the pool introduction at graduation, and the Big Red vault's
/// introduction at creation (the vault is a counterparty that cannot claim
/// reflections, so its bought tokens must never enter eligibility). Nothing
/// else — the token's accumulator is its own business.
interface ISigmaGoldLaunch {
    function isGoldHour() external view returns (bool);
    function setPool(address pool_) external;
    function setBigRed(address bigRed_) external;
}

/// Deploys Bagwork launch tokens (BAGWORK_CONTRACT_SPEC.md). Behind an
/// interface for the same reason the Big Red and Gold factories are: the
/// token's creation bytecode must not ride inside the contract every trade
/// touches.
interface ISigmaBagworkFactory {
    function create(
        string calldata name,
        string calldata symbol,
        uint256 totalSupply,
        address creator,
        uint16 taxBps
    ) external returns (address);
}

/// The two one-shot introductions a Bagwork token takes from its venue (spec
/// §4.5, reading A9): the venue's reserves and its buyback vault are
/// counterparties, not holders, and the token has to be told which they are.
interface ISigmaBagworkToken {
    function setPool(address pool) external;
    function setBigRed(address bigRed) external;
    /// The token's own transfer tax, 0-300 bps. Read so a buy's slippage
    /// floor and the quote views can speak in what the buyer RECEIVES.
    function taxBps() external view returns (uint16);
}

/// Deploys the PLAIN launch token (no holders share, not Bagwork) with the
/// caller as its launchpad. Behind an interface for the same reason the Gold
/// and Bagwork factories are: the token's creation code must not ride inside
/// every per-token market's (SigmaMarketDeployer carries the market's).
interface ISigmaLaunchTokenFactory {
    function create(string calldata name, string calldata symbol, uint256 totalSupply, address creator)
        external
        returns (address);
}

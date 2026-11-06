// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {SigmaFeeSplit} from "./SigmaFeeSplit.sol";
import {SigmaCurveMath} from "./SigmaCurveMath.sol";

interface ISigmaLaunchRegistry {
    function marketOf(address token) external view returns (address);
}

interface ISigmaMarketView {
    function markets(address token)
        external
        view
        returns (
            address,
            address,
            uint256 virtualQuote,
            uint256 virtualToken,
            uint256,
            uint256 realTokenReserves,
            uint256,
            uint256,
            uint256,
            uint256,
            uint64,
            address,
            bool graduated,
            bool,
            bool,
            uint64,
            address,
            uint64
        );
    function snipeTaxBpsFor(address buyer) external view returns (uint16);
    function goldWaived(uint256 fee) external view returns (uint256);
    function kind() external view returns (uint8);
}

interface ISigmaTaxedToken {
    function taxBps() external view returns (uint16);
}

/// @title SigmaMarketLens
/// @notice The pre-trade quotes for every SigmaMarket, deployed ONCE: the
///         shared curve's `quoteBuy`, `quoteBuyFor` and `quoteSell`, keyed by
///         token exactly as before, resolved through the factory's registry.
///         Kept off the market so their bytecode is not deposited once per
///         launch. Stateless; it moves nothing.
///
/// The arithmetic is the market's own: the same SigmaCurveMath.priceBuy the
/// trade runs, the market's own `snipeTaxBpsFor` (creator exempt) and its own
/// `goldWaived`, so a quote agrees with the transaction to the wei.
contract SigmaMarketLens {
    error UnknownMarket();
    error NotActive();

    uint8 private constant KIND_BAGWORK = 2;

    ISigmaLaunchRegistry public immutable factory;

    constructor(address factory_) {
        factory = ISigmaLaunchRegistry(factory_);
    }

    function marketOf(address token) public view returns (ISigmaMarketView m) {
        m = ISigmaMarketView(factory.marketOf(token));
        if (address(m) == address(0)) revert UnknownMarket();
    }

    function quoteBuy(address token, uint256 quoteIn)
        external
        view
        returns (uint256 tokensOut, uint256 fee, uint256 snipeTax, uint256 refund)
    {
        return _quoteBuy(token, quoteIn, address(0));
    }

    /// @notice `quoteBuy` for a NAMED buyer: the market's creator is quoted
    ///         with the snipe tax at zero, exactly as the trade charges them.
    function quoteBuyFor(address token, uint256 quoteIn, address buyer)
        external
        view
        returns (uint256 tokensOut, uint256 fee, uint256 snipeTax, uint256 refund)
    {
        return _quoteBuy(token, quoteIn, buyer);
    }

    function _quoteBuy(address token, uint256 quoteIn, address buyer)
        private
        view
        returns (uint256 tokensOut, uint256 fee, uint256 snipeTax, uint256 refund)
    {
        ISigmaMarketView m = marketOf(token);
        (,, uint256 vq, uint256 vt,, uint256 realTokens,,,,,,, bool graduated,,,,,) = m.markets(token);
        if (graduated) revert NotActive();
        SigmaCurveMath.BuyFill memory f =
            SigmaCurveMath.priceBuy(vq, vt, realTokens, quoteIn, m.snipeTaxBpsFor(buyer));
        uint256 waived = m.goldWaived(f.fee);
        tokensOut = f.tokensOut - _bagworkTax(m, token, f.tokensOut);
        fee = f.fee - waived;
        snipeTax = f.snipeTax;
        refund = f.refund + waived;
    }

    function quoteSell(address token, uint256 tokensIn) external view returns (uint256 quoteOut, uint256 fee) {
        ISigmaMarketView m = marketOf(token);
        (,, uint256 vq, uint256 vt, uint256 realQuote,,,,,,,,,,,,,) = m.markets(token);
        uint256 gross = SigmaCurveMath.sellQuoteOut(vq, vt, tokensIn - _bagworkTax(m, token, tokensIn));
        if (gross > realQuote) gross = realQuote;
        fee = SigmaFeeSplit.feeCut(gross, SigmaFeeSplit.TRADE_FEE_BPS);
        quoteOut = gross - fee;
        uint256 waived = m.goldWaived(fee);
        fee -= waived;
        quoteOut += waived;
    }

    function _bagworkTax(ISigmaMarketView m, address token, uint256 amount) private view returns (uint256) {
        if (m.kind() != KIND_BAGWORK) return 0;
        return (amount * ISigmaTaxedToken(token).taxBps()) / SigmaFeeSplit.BPS_DENOMINATOR;
    }
}

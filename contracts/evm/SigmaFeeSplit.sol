// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title SigmaFeeSplit
/// @notice THE ONE SOURCE of the Robinhood curve's fee legs and of the split
///         that divides the creator leg (docs/fee-split-pivot-2026-10-11.md §6).
///         Inlined (internal functions only), so there is nothing to link and
///         every contract that imports it compiles the same arithmetic.
///
/// Readers: SigmaBondingCurve (the shared curve still serving the testnet
/// markets created before the per-token split) and SigmaMarket (one per token).
/// scripts/verify-fee-invariants.ts §2b/§4c pin the constants and the
/// floor-floor-remainder division HERE, so a second copy of either in a
/// contract body is what that gate refuses.
///
/// 130 = 70 creator leg + 20 LP + 40 Sigma treasury, founder-locked 2026-09-06
/// (decision item 15 keeps Sigma's 40 on EVM). The creator leg is DIVIDED by
/// the launch's split, never added to: team + dev + holders == 70.
library SigmaFeeSplit {
    error SplitSumMismatch();
    error SplitTeamWalletRequired();
    error SelfReferral();
    error SplitHourInvalid();
    error BigRedNothingToRedirect();

    uint16 internal constant BPS_DENOMINATOR = 10_000;
    uint16 internal constant TRADE_FEE_BPS = 130; // 1.30% total
    /// The GROSS creator leg and the denominator of every split share.
    uint16 internal constant CREATOR_FEE_BPS = 70;
    uint16 internal constant LP_FEE_BPS = 20;
    uint16 internal constant TREASURY_FEE_BPS = 40;
    /// `hourUtc` sentinel for "no Golden Hour" (constants.rs NO_GOLD_HOUR).
    uint8 internal constant NO_GOLD_HOUR = 255;

    /// `ceil(amount * bps / 10_000)` — fees round UP, so no trade is fee-free.
    function feeCut(uint256 amount, uint16 bps) internal pure returns (uint256) {
        return (amount * bps + BPS_DENOMINATOR - 1) / BPS_DENOMINATOR;
    }

    /// `share` bps of a creator leg already cut from the fee — the ratio, with
    /// the chain's own leg as the denominator.
    function shareOfLeg(uint256 creatorLeg, uint16 share) internal pure returns (uint256) {
        return (creatorLeg * share) / CREATOR_FEE_BPS;
    }

    /// The three legs of a fee. The creator leg and lp are computed and Sigma's
    /// treasury takes the REMAINDER of the fee, before the leg is divided — so
    /// no share of the split, named or not, can reach Sigma's 40.
    function legs(uint256 fee) internal pure returns (uint256, uint256, uint256) {
        uint256 creatorLeg = (fee * CREATOR_FEE_BPS) / TRADE_FEE_BPS;
        uint256 lpCut = (fee * LP_FEE_BPS) / TRADE_FEE_BPS;
        uint256 treasuryCut = fee - creatorLeg - lpCut;
        return (creatorLeg, lpCut, treasuryCut);
    }

    /// The leg divided INSIDE itself: team and holders floored, the dev share
    /// the remainder, so the three sum to the leg to the wei and the dust lands
    /// with the creator (T1).
    function cuts(uint256 creatorLeg, uint16 teamBps, uint16 holdersBps)
        internal
        pure
        returns (uint256, uint256, uint256)
    {
        uint256 teamCut = shareOfLeg(creatorLeg, teamBps);
        uint256 holdersCut = shareOfLeg(creatorLeg, holdersBps);
        uint256 devCut = creatorLeg - teamCut - holdersCut;
        return (teamCut, holdersCut, devCut);
    }

    /// The HOLDERS cut on a fee of `fee` — what a Golden Hour waives (O4: the
    /// holders cut only, never the whole leg). The same two-step floor as
    /// `legs` then `cuts`, so a waiver equals the cut to the wei. The caller
    /// decides whether the hour is live.
    function holdersCutOf(uint256 fee, uint16 holdersBps) internal pure returns (uint256) {
        return shareOfLeg((fee * CREATOR_FEE_BPS) / TRADE_FEE_BPS, holdersBps);
    }

    /// The split, checked in this order:
    ///   · teamBps + devBps + holdersBps == CREATOR_FEE_BPS   (SplitSumMismatch)
    ///   · teamBps > 0  iff  teamWallet != address(0)         (SplitTeamWalletRequired)
    ///   · teamWallet != creator                              (SelfReferral)
    ///   · holdersBps > 0 ? hourUtc <= 23 : hourUtc == NO_GOLD_HOUR (SplitHourInvalid)
    ///   · bigRedBuybackBps > 0  =>  devBps > 0               (BigRedNothingToRedirect)
    function checkSplit(
        address teamWallet,
        uint16 teamBps,
        uint16 devBps,
        uint16 holdersBps,
        uint8 hourUtc,
        address creator,
        uint16 bigRedBuybackBps
    ) internal pure {
        // uint256 arithmetic so three uint16s cannot wrap past the check.
        if (uint256(teamBps) + devBps + holdersBps != CREATOR_FEE_BPS) revert SplitSumMismatch();
        if ((teamBps > 0) != (teamWallet != address(0))) revert SplitTeamWalletRequired();
        if (teamWallet == creator) revert SelfReferral();
        if (holdersBps > 0 ? hourUtc > 23 : hourUtc != NO_GOLD_HOUR) revert SplitHourInvalid();
        if (bigRedBuybackBps > 0 && devBps == 0) revert BigRedNothingToRedirect();
    }
}

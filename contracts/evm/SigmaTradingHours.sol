// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title SigmaTradingHours
/// @notice Whether a unix time falls inside a weekly UTC session: a set of
///         weekdays and one daily window [open, close). Pure and internal.
///
/// The stock escrow's default session is Mon-Fri 14:30:00 to 19:59:59 UTC
/// (EVM-STOCK-ESCROW-SPEC "Session code 1"): inside US regular hours under both
/// EST and EDT, so no daylight-saving rule is needed on chain. Holidays, early
/// closes and announced splits are refused off chain, from the exchange
/// calendar: nothing here knows about them.
///
/// It gates the DEADLINE only. The settling round is the first one the feed
/// writes at or after the deadline (SigmaChainlinkRound), and on the sparse
/// 24/5 feeds that can be hours later and outside regular hours, overnight
/// included, where the feed publishes an EMA. Nothing here keeps settlement
/// inside regular hours.
library SigmaTradingHours {
    uint256 internal constant DAY = 1 days;
    /// Bit i of a weekday mask is UTC weekday i, Monday = 0 ... Sunday = 6.
    uint8 internal constant MONDAY_TO_FRIDAY = 0x1F;
    /// UTC weekday of a Friday. In 14:30-20:00 UTC it is Friday in New York
    /// too, and the 24/5 feeds then close for the weekend that evening.
    uint256 internal constant FRIDAY = 4;

    /// @notice UTC weekday of `t`, Monday = 0 ... Sunday = 6. Day 0 of the unix
    ///         epoch, 1970-01-01, was a Thursday (3).
    function weekdayUtc(uint256 t) internal pure returns (uint256) {
        return (t / DAY + 3) % 7;
    }

    /// @notice Seconds since 00:00:00 UTC on the day of `t`.
    function secondOfDayUtc(uint256 t) internal pure returns (uint256) {
        return t % DAY;
    }

    /// @notice True when `t` falls on a weekday in `weekdays` and at or after
    ///         `open` and before `close` (seconds after 00:00 UTC).
    function inSession(uint256 t, uint8 weekdays, uint32 open, uint32 close)
        internal
        pure
        returns (bool)
    {
        uint256 second = secondOfDayUtc(t);
        return (uint256(weekdays) >> weekdayUtc(t)) & 1 == 1 && second >= open && second < close;
    }
}

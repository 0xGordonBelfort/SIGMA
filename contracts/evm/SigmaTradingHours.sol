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
library SigmaTradingHours {
    uint256 internal constant DAY = 1 days;
    /// Bit i of a weekday mask is UTC weekday i, Monday = 0 ... Sunday = 6.
    uint8 internal constant MONDAY_TO_FRIDAY = 0x1F;
    /// A mask may only use bits 0..6.
    uint8 internal constant ALL_WEEK = 0x7F;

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

/// PDA seed of `SharingConfig` — ["sharing-config", mint] under this program.
/// ⚠️ The launchpad and the DEX each carry a copy (`SHARING_CONFIG_SEED`) and
/// derive the config from it: the launchpad to admit this program's CPI, the
/// DEX to recognise a handed-over pool. A change here that is not made there
/// does not fail loudly on the DEX — the pool trades on the old split.
pub const SHARING_CONFIG_SEED: &[u8] = b"sharing-config";

/// Bytes allocated for every config, whatever the list's length. The list is
/// written once and may be up to `MAX_SHAREHOLDERS` long, so the account is
/// sized for the largest one at creation: nothing ever reallocates, and the
/// rent-exempt floor the distribution subtracts never moves.
pub const CONFIG_SPACE: usize = 1024;

/// `SharingConfig.version` written at creation.
pub const CONFIG_VERSION: u8 = 1;
/// `SharingConfig.status`: the only value this program writes.
pub const STATUS_ACTIVE: u8 = 0;

/// Longest share list. Bounded so one distribution's recipients fit a
/// transaction beside the seven named accounts.
pub const MAX_SHAREHOLDERS: usize = 10;

/// A share list sums to exactly this.
pub const BPS: u16 = 10_000;

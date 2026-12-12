// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {SigmaThesisEscrow} from "../../contracts/evm/SigmaThesisEscrow.sol";
import {SigmaThesisMarkets} from "../../contracts/evm/SigmaThesisMarkets.sol";
import {SigmaThesisBook} from "../../contracts/evm/SigmaThesisBook.sol";
import {SigmaTradingHours} from "../../contracts/evm/SigmaTradingHours.sol";
import {MockThesisFeed, MockThesisUSDC, ThesisEscrowHarness} from "./SigmaThesisEscrowMocks.sol";

/// The book's own arithmetic, reachable from a test: R1's value(q, p) and
/// Rk(V), and R7's rest lock, exactly as SigmaThesisBook computes them (the
/// same internal functions its matching and its seed sizing call).
contract ThesisBookMath is SigmaThesisBook {
    function value(uint64 q, uint8 p) external pure returns (uint64) {
        return _value(q, p);
    }

    function rk(uint64 v, uint16 rakeBps) external pure returns (uint64) {
        return _rk(v, rakeBps);
    }

    function restLock(uint64 left, uint8 p, uint64 vf, uint16 rakeBps) external pure returns (uint64) {
        return _restLock(left, p, vf, rakeBps);
    }
}

/// Replays the shared file's sections other than its scenarios (audit VC-3;
/// THESIS-BOOK-SPEC.md, "EVM stock escrow on OP" item 11), which the
/// scenario replay (SigmaThesisMarketsVectors.t.sol) never reads:
///   · `value` and `lock` through the book's own arithmetic;
///   · `rake`: r from the book's Rk, its legs from the core's _accrueRake
///     (the hook every fill calls), on a market of each rate case;
///   · `seed` through the deployable escrow's createMarket: the refusal and
///     its order, the size, the lock pulled and the rest never taken;
///   · `constants` against the compiled bounds, by behaviour: the book's R3
///     checks at LOT, MAX_QTY and the price range, Limits at the cap bounds,
///     the rates the core snapshots, the seed's id, and the defaults deploy.
///
/// Each section is decoded once, by key name (vm.parseJsonTypeArray), so the
/// order of the file's keys and keys this test does not read change nothing.
contract SigmaThesisSharedSectionsTest is Test {
    string internal constant FILE = "test/vectors/thesis-book.json";
    uint256 internal constant MONDAY = 1_797_206_400;
    uint256 internal constant NOW0 = MONDAY + 15 hours;
    uint64 internal constant T = uint64(MONDAY + 1 days + 16 hours);
    uint64 internal constant CLOSE = T - 1 hours;
    uint256 internal constant ABOVE = 101e8;
    address internal constant AUTHORITY = address(0xA11CE);
    address internal constant OVERRIDE = address(0x0FE4);
    address internal constant TREASURY = address(0x7EEA);

    struct JValue {
        string q;
        string p;
        string value;
    }

    struct JLock {
        string rates;
        string left;
        string p;
        string vf;
        string lock;
    }

    struct JRakeFill {
        string rates;
        string vf;
        string v;
        string r;
        string sigma;
        string author;
        string creator;
    }

    struct JRakeSplit {
        string rates;
        string[] values;
        string[] rakes;
        string totalValue;
        string totalRake;
        string rkTotal;
        string sigma;
        string author;
        string creator;
    }

    struct JSeed {
        string rakeBps;
        string amount;
        string price;
        string minSeed;
        string maxSeed;
        string result;
        string qty;
        string pulled;
        string kept;
    }

    struct JRate {
        string rakeBps;
        string sigmaBps;
        string authorBps;
        string creatorBps;
    }

    struct JRates {
        JRate creatorIsAuthor;
        JRate threeOneOne;
    }

    struct JDefaults {
        string minTrade;
        string sideCap;
        string fillCap;
        string minSeed;
        string maxSeed;
        bool sells;
    }

    struct JConstants {
        string lot;
        string maxQty;
        string priceMin;
        string priceMax;
        string bps;
        string seedId;
        string sideCapMin;
        string sideCapMax;
        string fillCapMin;
        string fillCapMax;
        JRates rates;
        JDefaults defaults;
    }

    MockThesisFeed internal feed;
    MockThesisFeed internal uptime;
    MockThesisUSDC internal usdc;
    string internal json;

    function setUp() public {
        vm.warp(NOW0);
        feed = new MockThesisFeed(8, "NVDA-USD (24/5)");
        feed.push(100e8, NOW0 - 10 minutes);
        uptime = new MockThesisFeed(0, "L2 Sequencer Uptime Status Feed");
        uptime.setMissingReverts(true);
        uptime.pushTo(1, 0, NOW0 - 30 days, NOW0 - 30 days);
        usdc = new MockThesisUSDC();
        json = vm.readFile(FILE);
    }

    // ── Helpers ─────────────────────────────────────────────────────────────

    function _u(string memory s) internal pure returns (uint256) {
        return vm.parseUint(s);
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    function _limits(uint256 minSeed, uint256 maxSeed) internal pure returns (SigmaThesisEscrow.Limits memory) {
        return SigmaThesisEscrow.Limits({
            minWindow: 24 hours,
            maxWindow: 30 days,
            closeBuffer: 1 hours,
            createExtraAge: 3 days,
            sessionOpen: 14 hours + 30 minutes,
            sessionClose: 20 hours,
            sessionDays: SigmaTradingHours.MONDAY_TO_FRIDAY,
            minDistanceBps: 50,
            minSeed: uint128(minSeed),
            maxSeed: uint128(maxSeed),
            minTrade: 1_000_000,
            sideCap: 64,
            fillCap: 8,
            sells: true,
            rateMax: 1_000,
            rateWindow: 60
        });
    }

    function _feeds() internal view returns (SigmaThesisEscrow.FeedInit[] memory fs) {
        fs = new SigmaThesisEscrow.FeedInit[](1);
        fs[0] = SigmaThesisEscrow.FeedInit({feed: address(feed), decimals: 8, heartbeat: 86_400});
    }

    function _constants() internal view returns (JConstants memory) {
        return abi.decode(
            vm.parseJsonType(
                json,
                ".constants",
                "VxConstants(string LOT,string MAX_QTY,string PRICE_MIN,string PRICE_MAX,string BPS,"
                "string SEED_ID,string SIDE_CAP_MIN,string SIDE_CAP_MAX,string FILL_CAP_MIN,"
                "string FILL_CAP_MAX,VxRates rates,VxDefaults defaults)"
                "VxDefaults(string min_trade,string side_cap,string fill_cap,string min_seed,"
                "string max_seed,bool sells)"
                "VxRate(string rake_bps,string sigma_bps,string author_bps,string creator_bps)"
                "VxRates(VxRate creator_is_author,VxRate three_one_one)"
            ),
            (JConstants)
        );
    }

    /// The total rake of a rate case named in the file.
    function _rakeOf(JConstants memory k, string memory rates) internal pure returns (uint16) {
        if (_eq(rates, "creator_is_author")) return uint16(_u(k.rates.creatorIsAuthor.rakeBps));
        require(_eq(rates, "three_one_one"), "unknown rate case");
        return uint16(_u(k.rates.threeOneOne.rakeBps));
    }

    // ── value and lock: the book's own arithmetic ───────────────────────────

    function test_valueAndLockSections() public {
        ThesisBookMath bm = new ThesisBookMath();
        JConstants memory k = _constants();
        JValue[] memory vs = abi.decode(
            vm.parseJsonTypeArray(json, ".value", "VxValue(string q,string p,string value)"), (JValue[])
        );
        assertGt(vs.length, 0, "no value vectors");
        for (uint256 i; i < vs.length; ++i) {
            assertEq(
                bm.value(uint64(_u(vs[i].q)), uint8(_u(vs[i].p))),
                _u(vs[i].value),
                string.concat("value[", vm.toString(i), "]")
            );
        }
        JLock[] memory ls = abi.decode(
            vm.parseJsonTypeArray(json, ".lock", "VxLock(string rates,string left,string p,string V,string lock)"),
            (JLock[])
        );
        assertGt(ls.length, 0, "no lock vectors");
        for (uint256 i; i < ls.length; ++i) {
            assertEq(
                bm.restLock(uint64(_u(ls[i].left)), uint8(_u(ls[i].p)), uint64(_u(ls[i].vf)), _rakeOf(k, ls[i].rates)),
                _u(ls[i].lock),
                string.concat("lock[", vm.toString(i), "]")
            );
        }
        emit log_named_uint("value vectors", vs.length);
        emit log_named_uint("lock vectors", ls.length);
    }

    // ── rake: r from the book's Rk, the legs from the core's _accrueRake ────

    /// A market on the stand-in escrow whose rates are the case's, holding
    /// enough (a $100M seed) that the rake, never the custody check, binds.
    function _rakeMarket(ThesisEscrowHarness esc, address creator, address author) internal returns (uint256 id) {
        usdc.mint(creator, 100_000_000e6);
        vm.prank(creator);
        usdc.approve(address(esc), type(uint256).max);
        vm.prank(creator);
        id = esc.createMarket(address(feed), true, ABOVE, CLOSE, T, 0, author, 100_000_000e6, 50);
    }

    function test_rakeSection() public {
        ThesisBookMath bm = new ThesisBookMath();
        JConstants memory k = _constants();
        ThesisEscrowHarness esc = new ThesisEscrowHarness(
            AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(uptime), _limits(1, 0), _feeds()
        );
        esc.setPullSeed(true);
        uint256 same = _rakeMarket(esc, address(0xAA), address(0xAA)); // 300 / 200 / 0
        uint256 other = _rakeMarket(esc, address(0xCC), address(0xAB)); // 300 / 100 / 100
        _checkRates(esc, same, k.rates.creatorIsAuthor);
        _checkRates(esc, other, k.rates.threeOneOne);

        JRakeFill[] memory fs = abi.decode(
            vm.parseJsonTypeArray(
                json,
                ".rake.fills",
                "VxRakeFill(string rates,string V,string v,string r,string sigma,string author,string creator)"
            ),
            (JRakeFill[])
        );
        assertGt(fs.length, 0, "no rake.fills vectors");
        for (uint256 i; i < fs.length; ++i) {
            string memory p = string.concat("rake.fills[", vm.toString(i), "]");
            uint256 id = _eq(fs[i].rates, "creator_is_author") ? same : other;
            uint16 rake = _rakeOf(k, fs[i].rates);
            uint64 vb = uint64(_u(fs[i].vf));
            uint64 v = uint64(_u(fs[i].v));
            uint256 r = bm.rk(vb + v, rake) - bm.rk(vb, rake);
            assertEq(r, _u(fs[i].r), string.concat(p, " r"));
            SigmaThesisEscrow.Market memory b = esc.getMarket(id);
            assertEq(esc.accrue(id, v, r), r, string.concat(p, " charged"));
            SigmaThesisEscrow.Market memory a = esc.getMarket(id);
            assertEq(a.heldSigma - b.heldSigma, _u(fs[i].sigma), string.concat(p, " sigma"));
            assertEq(a.heldAuthor - b.heldAuthor, _u(fs[i].author), string.concat(p, " author"));
            assertEq(a.heldCreator - b.heldCreator, _u(fs[i].creator), string.concat(p, " creator"));
        }

        JRakeSplit[] memory ss = abi.decode(
            vm.parseJsonTypeArray(
                json,
                ".rake.splits",
                "VxRakeSplit(string rates,string[] values,string[] rakes,string total_value,string total_rake,"
                "string rk_total,string sigma,string author,string creator)"
            ),
            (JRakeSplit[])
        );
        assertGt(ss.length, 0, "no rake.splits vectors");
        for (uint256 i; i < ss.length; ++i) {
            string memory p = string.concat("rake.splits[", vm.toString(i), "]");
            uint256 id = _eq(ss[i].rates, "creator_is_author") ? same : other;
            uint16 rake = _rakeOf(k, ss[i].rates);
            assertEq(ss[i].values.length, ss[i].rakes.length, string.concat(p, " shape"));
            SigmaThesisEscrow.Market memory b = esc.getMarket(id);
            uint64 vb;
            uint256 total;
            for (uint256 j; j < ss[i].values.length; ++j) {
                uint64 v = uint64(_u(ss[i].values[j]));
                uint256 r = bm.rk(vb + v, rake) - bm.rk(vb, rake);
                assertEq(r, _u(ss[i].rakes[j]), string.concat(p, " piece"));
                assertEq(esc.accrue(id, v, r), r, string.concat(p, " charged"));
                vb += v;
                total += r;
            }
            SigmaThesisEscrow.Market memory a = esc.getMarket(id);
            assertEq(vb, _u(ss[i].totalValue), string.concat(p, " total value"));
            assertEq(total, _u(ss[i].totalRake), string.concat(p, " total"));
            assertEq(bm.rk(vb, rake), _u(ss[i].rkTotal), string.concat(p, " Rk(total)"));
            assertEq(total, bm.rk(vb, rake), string.concat(p, " pieces sum to one buy's rake"));
            assertEq(a.heldSigma - b.heldSigma, _u(ss[i].sigma), string.concat(p, " sigma"));
            assertEq(a.heldAuthor - b.heldAuthor, _u(ss[i].author), string.concat(p, " author"));
            assertEq(a.heldCreator - b.heldCreator, _u(ss[i].creator), string.concat(p, " creator"));
        }
        emit log_named_uint("rake.fills vectors", fs.length);
        emit log_named_uint("rake.splits vectors", ss.length);
    }

    /// The rates the core snapshots for the market match the file's case.
    function _checkRates(ThesisEscrowHarness esc, uint256 id, JRate memory want) internal view {
        SigmaThesisEscrow.Market memory m = esc.getMarket(id);
        assertEq(m.sigmaBps, _u(want.sigmaBps), "sigma rate");
        assertEq(m.authorBps, _u(want.authorBps), "author rate");
        assertEq(m.creatorBps, _u(want.creatorBps), "creator rate");
        assertEq(uint256(m.sigmaBps) + m.authorBps + m.creatorBps, _u(want.rakeBps), "rake total");
    }

    // ── seed: through the deployable escrow's createMarket ──────────────────

    function test_seedSection() public {
        JSeed[] memory ss = abi.decode(
            vm.parseJsonTypeArray(
                json,
                ".seed",
                "VxSeed(string rake_bps,string amount,string price,string min_seed,string max_seed,string result,"
                "string qty,string pulled,string kept)"
            ),
            (JSeed[])
        );
        assertGt(ss.length, 0, "no seed vectors");
        for (uint256 i; i < ss.length; ++i) {
            string memory p = string.concat("seed[", vm.toString(i), "]");
            // The toast case (the creator authors): 300 + 200 = 500 bps.
            assertEq(_u(ss[i].rakeBps), 500, string.concat(p, " rake"));
            SigmaThesisMarkets esc = new SigmaThesisMarkets(
                AUTHORITY,
                OVERRIDE,
                TREASURY,
                address(usdc),
                address(uptime),
                _limits(_u(ss[i].minSeed), _u(ss[i].maxSeed)),
                _feeds()
            );
            address creator = address(uint160(0xC0DE0000 + i));
            uint256 amount = _u(ss[i].amount);
            usdc.mint(creator, amount);
            vm.prank(creator);
            usdc.approve(address(esc), type(uint256).max);
            uint256 before = usdc.balanceOf(creator);
            vm.prank(creator);
            (bool ok, bytes memory ret) = address(esc).call(
                abi.encodeCall(
                    SigmaThesisEscrow.createMarket,
                    (address(feed), true, ABOVE, CLOSE, T, 0, creator, amount, uint8(_u(ss[i].price)))
                )
            );
            assertEq(ok ? "ok" : _name(ret), ss[i].result, string.concat(p, " result"));
            uint256 taken = before - usdc.balanceOf(creator);
            if (!ok) {
                assertEq(taken, 0, string.concat(p, " a refusal takes nothing"));
                continue;
            }
            uint256 id = abi.decode(ret, (uint256));
            SigmaThesisBook.Order memory o = esc.book().orderOf(id, 1);
            assertEq(o.rem, _u(ss[i].qty), string.concat(p, " qty"));
            assertEq(o.lock, _u(ss[i].pulled), string.concat(p, " lock"));
            assertEq(taken, _u(ss[i].pulled), string.concat(p, " pulled"));
            assertEq(amount - taken, _u(ss[i].kept), string.concat(p, " kept"));
        }
        emit log_named_uint("seed vectors replayed through createMarket", ss.length);
    }

    function _name(bytes memory err) internal pure returns (string memory) {
        bytes4 s = bytes4(err);
        if (s == SigmaThesisEscrow.SeedOutOfRange.selector) return "SeedOutOfRange";
        if (s == SigmaThesisBook.PriceOutOfRange.selector) return "PriceOutOfRange";
        if (s == SigmaThesisBook.BadQuantity.selector) return "BadQuantity";
        return string.concat("unmapped 0x", vm.toString(abi.encodePacked(s)));
    }

    // ── constants: against the compiled bounds, by behaviour ────────────────

    function test_constantsAgainstCompiledBounds() public {
        JConstants memory k = _constants();
        uint64 lot = uint64(_u(k.lot));
        uint64 maxQty = uint64(_u(k.maxQty));
        uint8 pMin = uint8(_u(k.priceMin));
        uint8 pMax = uint8(_u(k.priceMax));
        assertEq(_u(k.bps), 10_000, "BPS");
        assertEq(maxQty % lot, 0, "MAX_QTY is whole lots");

        SigmaThesisMarkets esc = new SigmaThesisMarkets(
            AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(uptime), _limits(100e6, 0), _feeds()
        );
        assertEq(esc.BPS(), _u(k.bps), "the core's BPS");
        address creator = address(0xC0DE);
        address trader = address(0x7EAD);
        usdc.mint(creator, 105e6);
        vm.prank(creator);
        usdc.approve(address(esc), type(uint256).max);
        vm.prank(creator);
        uint256 id = esc.createMarket(address(feed), true, ABOVE, CLOSE, T, 0, creator, 105e6, 50);

        // The seed is order SEED_ID, and ids rise by one from it.
        uint64 seedId = uint64(_u(k.seedId));
        assertEq(esc.book().orderOf(id, seedId).owner, creator, "SEED_ID is the seed");
        assertEq(esc.book().bookOf(id).nextId, seedId + 1, "the next id follows the seed");

        // The price range: one past each end is refused; each end passes R3.3
        // and R3.4 (one lot then fails R3.6, a sell of shares not held).
        _expectPlace(esc, trader, id, SELL_YES_, pMin - 1, lot, SigmaThesisBook.PriceOutOfRange.selector);
        _expectPlace(esc, trader, id, SELL_YES_, pMax + 1, lot, SigmaThesisBook.PriceOutOfRange.selector);
        _expectPlace(esc, trader, id, SELL_YES_, pMin, lot, SigmaThesisBook.BelowMinimum.selector);
        _expectPlace(esc, trader, id, SELL_YES_, pMax, lot, SigmaThesisBook.BelowMinimum.selector);
        // LOT: one lot passes R3.4; anything off the lot grid does not.
        _expectPlace(esc, trader, id, SELL_YES_, 50, lot - 1, SigmaThesisBook.BadQuantity.selector);
        _expectPlace(esc, trader, id, SELL_YES_, 50, lot + 1, SigmaThesisBook.BadQuantity.selector);
        // MAX_QTY: passes R3.4 (and fails R3.7); one lot more does not.
        _expectPlace(esc, trader, id, SELL_YES_, pMin, maxQty, SigmaThesisBook.NotEnoughShares.selector);
        _expectPlace(esc, trader, id, SELL_YES_, pMin, maxQty + lot, SigmaThesisBook.BadQuantity.selector);

        // The cap bounds: accepted at each end, refused one past it.
        _limitsAt(uint16(_u(k.sideCapMin)), 8, true, "SIDE_CAP_MIN");
        _limitsAt(uint16(_u(k.sideCapMax)), 8, true, "SIDE_CAP_MAX");
        _limitsAt(uint16(_u(k.sideCapMin)) - 1, 8, false, "SIDE_CAP_MIN - 1");
        _limitsAt(uint16(_u(k.sideCapMax)) + 1, 8, false, "SIDE_CAP_MAX + 1");
        _limitsAt(64, uint8(_u(k.fillCapMin)), true, "FILL_CAP_MIN");
        _limitsAt(64, uint8(_u(k.fillCapMax)), true, "FILL_CAP_MAX");
        _limitsAt(64, uint8(_u(k.fillCapMin)) - 1, false, "FILL_CAP_MIN - 1");
        _limitsAt(64, uint8(_u(k.fillCapMax)) + 1, false, "FILL_CAP_MAX + 1");

        // The rates the core snapshots for each case.
        _checkRateCase(esc, true, k.rates.creatorIsAuthor);
        _checkRateCase(esc, false, k.rates.threeOneOne);

        // The defaults deploy, with sells on (B1) and a minimum at the $1
        // floor or above.
        assertTrue(k.defaults.sells, "sells on by default");
        assertGe(_u(k.defaults.minTrade), 1e6, "the $1 floor");
        SigmaThesisEscrow.Limits memory d = _limits(_u(k.defaults.minSeed), _u(k.defaults.maxSeed));
        d.minTrade = uint128(_u(k.defaults.minTrade));
        d.sideCap = uint16(_u(k.defaults.sideCap));
        d.fillCap = uint8(_u(k.defaults.fillCap));
        d.sells = k.defaults.sells;
        d.rateMax = uint16(_opt(".constants.defaults.rate_max", 30));
        d.rateWindow = uint32(_opt(".constants.defaults.rate_window", 60));
        _deploys(d, true, "the file's defaults");

        // The third decision's compiled bounds, where the file states them.
        _boundIfStated(".constants.MIN_TRADE_FLOOR", 0);
        _boundIfStated(".constants.RATE_MAX_MIN", 1);
        _boundIfStated(".constants.RATE_MAX_MAX", 2);
        _boundIfStated(".constants.RATE_WINDOW_MIN", 3);
        _boundIfStated(".constants.RATE_WINDOW_MAX", 4);
    }

    uint8 internal constant SELL_YES_ = 2;

    function _expectPlace(SigmaThesisMarkets esc, address who, uint256 id, uint8 kind, uint8 price, uint64 qty, bytes4 err)
        internal
    {
        vm.expectRevert(err);
        vm.prank(who);
        esc.placeOrder(id, kind, price, qty, false);
    }

    function _limitsAt(uint16 sideCap, uint8 fillCap, bool ok, string memory what) internal {
        SigmaThesisEscrow.Limits memory l = _limits(100e6, 0);
        l.sideCap = sideCap;
        l.fillCap = fillCap;
        _deploys(l, ok, what);
    }

    /// The deployable escrow takes `l` (ok) or refuses it with InvalidLimits,
    /// with `what` named in the failure either way.
    function _deploys(SigmaThesisEscrow.Limits memory l, bool ok, string memory what) internal {
        try new SigmaThesisMarkets(AUTHORITY, OVERRIDE, TREASURY, address(usdc), address(uptime), l, _feeds()) {
            assertTrue(ok, string.concat(what, ": OP accepts a value past its compiled bound"));
        } catch (bytes memory err) {
            assertTrue(!ok, string.concat(what, ": OP's compiled bounds refuse the file's value"));
            assertEq(bytes4(err), SigmaThesisEscrow.InvalidLimits.selector, string.concat(what, ": InvalidLimits"));
        }
    }

    function _checkRateCase(SigmaThesisMarkets esc, bool sameKey, JRate memory want) internal pure {
        (uint16 s, uint16 a, uint16 c) = esc.rakeRatesFor(address(0xAB), sameKey ? address(0xAB) : address(0xCD));
        assertEq(s, _u(want.sigmaBps), "sigma rate");
        assertEq(a, _u(want.authorBps), "author rate");
        assertEq(c, _u(want.creatorBps), "creator rate");
        assertEq(uint256(s) + a + c, _u(want.rakeBps), "rake total");
    }

    /// A value the file may state (the scenario terms always carry R12's).
    function _opt(string memory key, uint256 fallback_) internal returns (uint256) {
        if (vm.keyExistsJson(json, key)) return vm.parseUint(vm.parseJsonString(json, key));
        emit log_named_string("not in the file, OP's default used", key);
        return fallback_;
    }

    /// One of the third decision's compiled bounds, if the file names it:
    /// Limits at the bound deploy, and one past it (below a minimum, above a
    /// maximum) is refused. 0: the minTrade floor; 1–2: rateMax's minimum and
    /// maximum; 3–4: rateWindow's.
    function _boundIfStated(string memory key, uint8 which) internal {
        if (!vm.keyExistsJson(json, key)) {
            emit log_named_string("bound not in the file (OP's compiled one is unit-tested)", key);
            return;
        }
        uint256 bound_ = vm.parseUint(vm.parseJsonString(json, key));
        bool isMin = which == 0 || which == 1 || which == 3;
        for (uint256 pass; pass < 2; ++pass) {
            uint256 v = pass == 0 ? bound_ : (isMin ? bound_ - 1 : bound_ + 1);
            SigmaThesisEscrow.Limits memory l = _limits(100e6, 0);
            if (which == 0) l.minTrade = uint128(v);
            else if (which <= 2) l.rateMax = uint16(v);
            else l.rateWindow = uint32(v);
            _deploys(l, pass == 0, pass == 0 ? key : string.concat(key, isMin ? " - 1" : " + 1"));
        }
    }
}

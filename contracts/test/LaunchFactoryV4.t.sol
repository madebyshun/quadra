// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IB20} from "base-std/interfaces/IB20.sol";
import {IB20Factory} from "base-std/interfaces/IB20Factory.sol";
import {StdPrecompiles} from "base-std/StdPrecompiles.sol";
import {B20FactoryLib} from "base-std/lib/B20FactoryLib.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {LaunchFactoryV4} from "../src/LaunchFactoryV4.sol";
import {LaunchHookV4} from "../src/LaunchHookV4.sol";
import {HookSaltV4} from "../script/HookSaltV4.sol";

/// @dev Refuses ETH until told otherwise, so a refused payout can later be withdrawn.
contract Taker4 {
    bool public open;

    function openUp() external {
        open = true;
    }

    function withdrawFrom(LaunchFactoryV4 f, Currency c) external {
        f.withdraw(c);
    }

    receive() external payable {
        require(open, "closed");
    }
}

/// @dev Burns every unit of gas it is given.
contract GasBurner4 {
    receive() external payable {
        while (true) {}
    }
}

/// @dev Collects again from inside the payment it receives.
contract Reenterer4 {
    LaunchFactoryV4 public f;
    address public token;

    function arm(LaunchFactoryV4 factory, address t) external {
        f = factory;
        token = t;
    }

    receive() external payable {
        f.collect(token);
    }
}

/// @dev A minimal ERC-20 whose transfers can return nothing or false, or refuse one recipient.
contract OddToken4 {
    enum Mode {
        Normal,
        NoReturn,
        ReturnsFalse
    }

    Mode public mode;
    mapping(address => bool) public refuses;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function setMode(Mode m) external {
        mode = m;
    }

    function refuse(address to, bool yes) external {
        refuses[to] = yes;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        return _move(msg.sender, to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        return _move(from, to, amount);
    }

    function _move(address from, address to, uint256 amount) private returns (bool) {
        if (mode == Mode.ReturnsFalse || refuses[to]) return false;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        if (mode == Mode.NoReturn) {
            assembly {
                return(0, 0)
            }
        }
        return true;
    }
}

/// @dev Against the REAL B20 precompile and a REAL Uniswap v4 PoolManager, like the v3 suite.
contract LaunchFactoryV4Test is Test {
    using PoolIdLibrary for PoolKey;

    int24 internal constant START = 191_200;
    int24 internal constant STOCK_START = 382_000;
    uint24 internal constant ONE = 10_000;
    uint256 internal constant SUPPLY = 1_000_000_000e18;
    /// where `_locked` lives (`base-forge inspect LaunchFactoryV4 storage-layout`)
    uint256 internal constant LOCK_SLOT = 10;

    IPoolManager internal manager;
    PoolSwapTest internal router;
    PoolModifyLiquidityTest internal lpRouter;
    LaunchFactoryV4 internal factory;
    LaunchHookV4 internal hook;
    IB20 internal stock;

    address internal protocol = makeAddr("protocol");
    address internal admin = makeAddr("admin");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal rewards = makeAddr("rewards");
    address internal team = makeAddr("team");
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    event LaunchTerms(address indexed token, LaunchHookV4.Terms terms, LaunchFactoryV4.Routes routes);
    event Burnt(address indexed token, uint256 quoteIn, uint256 tokens);
    event Referred(address indexed token, address indexed referrer);
    event ReferralIgnored(address indexed token, address indexed referrer);

    function setUp() public {
        vm.warp(1_760_000_000);
        manager = new PoolManager(address(this));
        router = new PoolSwapTest(manager);
        lpRouter = new PoolModifyLiquidityTest(manager);
        address next = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        (bytes32 salt,) = HookSaltV4.find(next, HookSaltV4.initCodeHash(manager, SUPPLY));
        factory = new LaunchFactoryV4(manager, protocol, admin, START, salt);
        hook = factory.hook();
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
        stock = _stock("NVDAc", bytes32(uint256(77)));
        vm.prank(admin);
        factory.setQuote(address(stock), true, STOCK_START);
    }

    // ───────────────────────────────────────────────────────────── helpers

    function _stock(string memory symbol, bytes32 salt) internal returns (IB20 s) {
        bytes[] memory init = new bytes[](2);
        init[0] = abi.encodeCall(IB20.mint, (alice, 1_000e8));
        init[1] = abi.encodeCall(IB20.mint, (bob, 1_000e8));
        s = IB20(
            StdPrecompiles.B20_FACTORY.createB20(
                IB20Factory.B20Variant.ASSET, salt, B20FactoryLib.encodeAssetCreateParams(symbol, symbol, address(this), 8), init
            )
        );
    }

    /// 1%, opening 50% over 15 s, no tiers, no limit.
    function _terms() internal pure returns (LaunchHookV4.Terms memory) {
        return LaunchHookV4.Terms({fee: ONE, openingFee: 500_000, window: 15, tieredSells: false, limitBps: 0, limitSecs: 0});
    }

    function _plain() internal pure returns (LaunchHookV4.Terms memory) {
        return LaunchHookV4.Terms({fee: ONE, openingFee: ONE, window: 0, tieredSells: false, limitBps: 0, limitSecs: 0});
    }

    function _noRoutes() internal pure returns (LaunchFactoryV4.Routes memory r) {}

    /// burn 25%, rewards 25%, team 10%, creator the remaining 40% of the creator side.
    function _mixed() internal view returns (LaunchFactoryV4.Routes memory) {
        return LaunchFactoryV4.Routes({burnBps: 2_500, rewardsBps: 2_500, walletBps: 1_000, rewards: rewards, wallet: team});
    }

    function _p(
        bytes32 salt,
        address quote,
        uint256 quoteIn,
        LaunchHookV4.Terms memory t,
        LaunchFactoryV4.Routes memory r,
        address referrer
    ) internal pure returns (LaunchFactoryV4.LaunchParams memory) {
        return LaunchFactoryV4.LaunchParams({
            name: "Moon Cat",
            symbol: "MCAT",
            contractURI: "data:application/json,{}",
            salt: salt,
            quote: quote,
            quoteIn: quoteIn,
            referrer: referrer,
            terms: t,
            routes: r
        });
    }

    function _launch(address who, uint256 eth, bytes32 salt, LaunchHookV4.Terms memory t, LaunchFactoryV4.Routes memory r)
        internal
        returns (address token)
    {
        vm.prank(who);
        token = factory.launch{value: eth}(_p(salt, address(0), eth, t, r, address(0)));
    }

    function _saltFor(address who, address quote, bool tokenAbove) internal view returns (bytes32 salt) {
        for (uint256 i = 1; ; i++) {
            salt = bytes32(i);
            if ((factory.predictToken(who, salt) > quote) == tokenAbove) return salt;
        }
    }

    function _launchOn(address who, address quote, uint256 amount, bool tokenAbove, LaunchFactoryV4.Routes memory r)
        internal
        returns (address token)
    {
        bytes32 salt = _saltFor(who, quote, tokenAbove);
        vm.startPrank(who);
        IB20(quote).approve(address(factory), amount);
        token = factory.launch(_p(salt, quote, amount, _plain(), r, address(0)));
        vm.stopPrank();
    }

    function _key(address token) internal view returns (PoolKey memory) {
        return factory.launches(token).key;
    }

    function _id(address token) internal view returns (PoolId) {
        return _key(token).toId();
    }

    function _quoteOf(address token) internal view returns (address) {
        PoolKey memory key = _key(token);
        return Currency.unwrap(Currency.unwrap(key.currency1) == token ? key.currency0 : key.currency1);
    }

    function _buy(address who, address token, uint256 amountIn) internal returns (uint256 got) {
        PoolKey memory key = _key(token);
        bool tokenIs1 = Currency.unwrap(key.currency1) == token;
        address quote = _quoteOf(token);
        uint256 before = IB20(token).balanceOf(who);
        vm.startPrank(who);
        if (quote != address(0)) IB20(quote).approve(address(router), amountIn);
        router.swap{value: quote == address(0) ? amountIn : 0}(
            key,
            SwapParams({
                zeroForOne: tokenIs1,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: tokenIs1 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        vm.stopPrank();
        got = IB20(token).balanceOf(who) - before;
    }

    function _sell(address who, address token, uint256 amount) internal {
        PoolKey memory key = _key(token);
        bool tokenIs1 = Currency.unwrap(key.currency1) == token;
        vm.startPrank(who);
        IB20(token).approve(address(router), amount);
        router.swap(
            key,
            SwapParams({
                zeroForOne: !tokenIs1,
                amountSpecified: -int256(amount),
                sqrtPriceLimitX96: tokenIs1 ? TickMath.MAX_SQRT_PRICE - 1 : TickMath.MIN_SQRT_PRICE + 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        vm.stopPrank();
    }

    // ───────────────────────────────────────────────────────────── deploy

    function test_deploy_wiresTheHook() public view {
        assertEq(hook.factory(), address(factory));
        assertEq(address(hook.poolManager()), address(manager));
        assertEq(hook.supply(), SUPPLY);
        assertEq(factory.protocolRecipient(), protocol);
        assertEq(factory.quoteAdmin(), admin);
        (bool on, int24 tick) = factory.quotes(address(0));
        assertTrue(on);
        assertEq(tick, START);
        // exactly its four permission bits
        assertEq(uint160(address(hook)) & 0x3FFF, HookSaltV4.FLAGS);
    }

    function test_deploy_refusesZeroAddressesAndBadTick() public {
        vm.expectRevert(LaunchFactoryV4.ZeroAddress.selector);
        new LaunchFactoryV4(IPoolManager(address(0)), protocol, admin, START, 0);
        vm.expectRevert(LaunchFactoryV4.ZeroAddress.selector);
        new LaunchFactoryV4(manager, address(0), admin, START, 0);
        vm.expectRevert(LaunchFactoryV4.ZeroAddress.selector);
        new LaunchFactoryV4(manager, protocol, address(0), START, 0);
        vm.expectRevert(LaunchFactoryV4.BadStartTick.selector);
        new LaunchFactoryV4(manager, protocol, admin, START + 1, 0);
    }

    // ───────────────────────────────────────────────────────────── terms

    function _expectBad(LaunchHookV4.Terms memory t) internal {
        vm.expectRevert(LaunchHookV4.BadTerms.selector);
        hook.check(t);
    }

    function test_terms_bounds() public {
        LaunchHookV4.Terms memory t = _plain();
        hook.check(t);
        t.fee = 2_500;
        t.openingFee = 2_500;
        _expectBad(t); // below 0.5%
        t.fee = 52_500;
        t.openingFee = 52_500;
        _expectBad(t); // above 5%
        t.fee = 11_000;
        t.openingFee = 11_000;
        _expectBad(t); // not a 0.25% step
        t = _plain();
        t.openingFee = 9_000;
        _expectBad(t); // opening below the fee
        t.openingFee = 900_000;
        t.window = 10;
        _expectBad(t); // opening above 80%
        t.openingFee = 500_000;
        t.window = 0;
        _expectBad(t); // an opening with no window
        t.openingFee = ONE;
        t.window = 10;
        _expectBad(t); // a window with no opening
        t.openingFee = 500_000;
        t.window = 121;
        _expectBad(t); // window too long
        t = _plain();
        t.limitSecs = 60;
        _expectBad(t); // seconds with no limit
        t.limitBps = 5;
        _expectBad(t); // limit below 0.1%
        t.limitBps = 600;
        _expectBad(t); // limit above 5%
        t.limitBps = 100;
        t.limitSecs = 0;
        _expectBad(t); // a limit with no time
        t.limitSecs = 3_601;
        _expectBad(t); // a limit over an hour
        t.limitSecs = 3_600;
        hook.check(t);
        t = LaunchHookV4.Terms({fee: 50_000, openingFee: 500_000, window: 120, tieredSells: true, limitBps: 10, limitSecs: 1});
        hook.check(t);
    }

    function test_register_onlyTheFactory_once_andChecked() public {
        PoolId id = PoolId.wrap(bytes32(uint256(1)));
        vm.expectRevert(LaunchHookV4.NotFactory.selector);
        hook.register(id, _plain(), true);
        LaunchHookV4.Terms memory bad = _plain();
        bad.fee = 1;
        vm.prank(address(factory));
        vm.expectRevert(LaunchHookV4.BadTerms.selector);
        hook.register(id, bad, true);
        vm.prank(address(factory));
        hook.register(id, _plain(), true);
        vm.prank(address(factory));
        vm.expectRevert(LaunchHookV4.AlreadyRegistered.selector);
        hook.register(id, _plain(), false);
    }

    function test_hookCalls_onlyFromThePoolManager() public {
        PoolKey memory key;
        SwapParams memory sp;
        ModifyLiquidityParams memory mp;
        BalanceDelta d;
        vm.expectRevert(LaunchHookV4.NotPoolManager.selector);
        hook.beforeInitialize(address(this), key, 0);
        vm.expectRevert(LaunchHookV4.NotPoolManager.selector);
        hook.beforeAddLiquidity(address(this), key, mp, "");
        vm.expectRevert(LaunchHookV4.NotPoolManager.selector);
        hook.beforeSwap(address(this), key, sp, "");
        vm.expectRevert(LaunchHookV4.NotPoolManager.selector);
        hook.afterSwap(address(this), key, sp, d, "");
    }

    function test_nobodyElseOpensAPoolWithTheHook() public {
        PoolKey memory key = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(address(stock)),
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: 200,
            hooks: IHooks(address(hook))
        });
        vm.expectRevert(
            abi.encodeWithSelector(
                CustomRevert.WrappedError.selector,
                address(hook),
                IHooks.beforeInitialize.selector,
                abi.encodeWithSelector(LaunchHookV4.NotFactory.selector),
                abi.encodeWithSelector(bytes4(keccak256("HookCallFailed()")))
            )
        );
        manager.initialize(key, TickMath.getSqrtPriceAtTick(0));
    }

    // ───────────────────────────────────────────────────────────── launching

    function test_launch_recordsTermsRoutesAndBuys() public {
        bytes32 salt = bytes32(uint256(9));
        address predicted = factory.predictToken(alice, salt);
        vm.expectEmit(true, false, false, true, address(factory));
        emit LaunchTerms(predicted, _terms(), _mixed());
        address token = _launch(alice, 0.1 ether, salt, _terms(), _mixed());
        assertEq(token, predicted);
        assertGt(IB20(token).balanceOf(alice), 0);
        LaunchHookV4.Pool memory pool = hook.pools(_id(token));
        assertEq(pool.terms.fee, ONE);
        assertEq(pool.terms.openingFee, 500_000);
        assertEq(pool.openedAt, block.timestamp);
        assertEq(pool.tokenIs1, token > address(0));
        LaunchFactoryV4.Routes memory r = factory.routesOf(token);
        assertEq(r.burnBps, 2_500);
        assertEq(r.wallet, team);
        if (pool.tokenIs1) assertEq(factory.positions(token).tickUpper, START);
        else assertEq(factory.positions(token).tickLower, -START);
        assertEq(factory.launches(token).creator, alice);
        // the supply is in the pool, nothing left in the factory
        assertEq(IB20(token).balanceOf(address(factory)), 0);
    }

    function test_launchSalt_bindsTheCaller() public view {
        bytes32 salt = bytes32(uint256(5));
        assertEq(factory.launchSalt(alice, salt), keccak256(abi.encode(alice, salt)));
        assertTrue(factory.launchSalt(alice, salt) != factory.launchSalt(bob, salt));
    }

    function test_launch_withNoFirstBuy() public {
        address token = _launch(alice, 0, bytes32(uint256(2)), _plain(), _noRoutes());
        assertEq(IB20(token).balanceOf(alice), 0);
    }

    function test_launch_refusals() public {
        vm.startPrank(alice);
        vm.expectRevert(LaunchFactoryV4.QuoteNotEnabled.selector);
        factory.launch(_p(bytes32(uint256(1)), address(0xBEEF), 0, _plain(), _noRoutes(), address(0)));
        vm.expectRevert(LaunchFactoryV4.WrongValue.selector);
        factory.launch{value: 1}(_p(bytes32(uint256(1)), address(0), 2, _plain(), _noRoutes(), address(0)));
        vm.expectRevert(LaunchFactoryV4.WrongValue.selector);
        factory.launch{value: 1}(_p(bytes32(uint256(1)), address(stock), 0, _plain(), _noRoutes(), address(0)));
        LaunchHookV4.Terms memory bad = _plain();
        bad.fee = 7;
        vm.expectRevert(LaunchHookV4.BadTerms.selector);
        factory.launch(_p(bytes32(uint256(1)), address(0), 0, bad, _noRoutes(), address(0)));
        LaunchFactoryV4.Routes memory r = _mixed();
        r.burnBps = 9_000;
        vm.expectRevert(LaunchFactoryV4.BadRoutes.selector);
        factory.launch(_p(bytes32(uint256(1)), address(0), 0, _plain(), r, address(0)));
        vm.stopPrank();
    }

    function test_routes_needAnAddressExactlyWhenUsed() public {
        LaunchFactoryV4.Routes memory r = _mixed();
        factory.checkRoutes(r);
        r.rewards = address(0);
        vm.expectRevert(LaunchFactoryV4.BadRoutes.selector);
        factory.checkRoutes(r);
        r = _noRoutes();
        r.rewards = rewards;
        vm.expectRevert(LaunchFactoryV4.BadRoutes.selector);
        factory.checkRoutes(r);
        r = _mixed();
        r.wallet = address(0);
        vm.expectRevert(LaunchFactoryV4.BadRoutes.selector);
        factory.checkRoutes(r);
        r = _noRoutes();
        r.wallet = team;
        vm.expectRevert(LaunchFactoryV4.BadRoutes.selector);
        factory.checkRoutes(r);
        r = LaunchFactoryV4.Routes({burnBps: 10_000, rewardsBps: 0, walletBps: 0, rewards: address(0), wallet: address(0)});
        factory.checkRoutes(r);
    }

    function test_launch_onAStock_bothSides() public {
        address above = _launchOn(alice, address(stock), 10e8, true, _noRoutes());
        address below = _launchOn(bob, address(stock), 10e8, false, _noRoutes());
        assertGt(IB20(above).balanceOf(alice), 0);
        assertGt(IB20(below).balanceOf(bob), 0);
        assertTrue(hook.pools(_id(above)).tokenIs1);
        assertFalse(hook.pools(_id(below)).tokenIs1);
    }

    function test_launch_aQuoteThatRefusesThePull() public {
        OddToken4 odd = new OddToken4();
        odd.mint(alice, 1e18);
        vm.prank(admin);
        factory.setQuote(address(odd), true, START);
        odd.setMode(OddToken4.Mode.ReturnsFalse);
        bytes32 salt = bytes32(uint256(1));
        vm.startPrank(alice);
        odd.approve(address(factory), 1e15);
        vm.expectRevert(LaunchFactoryV4.TransferFailed.selector);
        factory.launch(_p(salt, address(odd), 1e15, _plain(), _noRoutes(), address(0)));
        vm.stopPrank();
    }

    function test_referrers_approvedIgnoredAndNone() public {
        address app = makeAddr("app");
        vm.prank(alice);
        vm.expectRevert(LaunchFactoryV4.NotAllowed.selector);
        factory.setReferrer(app, true);
        vm.prank(protocol);
        vm.expectRevert(LaunchFactoryV4.ZeroAddress.selector);
        factory.setReferrer(address(0), true);
        // not yet approved: recorded as none
        bytes32 s1 = bytes32(uint256(31));
        vm.expectEmit(true, true, false, false, address(factory));
        emit ReferralIgnored(factory.predictToken(alice, s1), app);
        vm.prank(alice);
        address ignored = factory.launch(_p(s1, address(0), 0, _plain(), _noRoutes(), app));
        assertEq(factory.referrerOf(ignored), address(0));
        vm.prank(protocol);
        factory.setReferrer(app, true);
        assertTrue(factory.approvedReferrers(app));
        bytes32 s2 = bytes32(uint256(32));
        vm.expectEmit(true, true, false, false, address(factory));
        emit Referred(factory.predictToken(alice, s2), app);
        vm.prank(alice);
        address referred = factory.launch(_p(s2, address(0), 0, _plain(), _noRoutes(), app));
        assertEq(factory.referrerOf(referred), app);
        // a referred coin pays the referrer 5%, the protocol 15%
        _buy(bob, referred, 1 ether);
        uint256 appBefore = app.balance;
        uint256 protocolBefore = protocol.balance;
        factory.collect(referred);
        uint256 toApp = app.balance - appBefore;
        uint256 toProtocol = protocol.balance - protocolBefore;
        assertGt(toApp, 0);
        assertApproxEqAbs(toProtocol, toApp * 3, 10);
    }

    // ───────────────────────────────────────────────────────────── the fee on each swap

    function test_opening_fallsToTheFee() public {
        address token = _launch(alice, 0, bytes32(uint256(3)), _terms(), _noRoutes());
        PoolId id = _id(token);
        assertEq(hook.currentFee(id), 500_000);
        vm.warp(block.timestamp + 5);
        assertEq(hook.currentFee(id), ONE + uint24(uint256(500_000 - ONE) * 10 / 15));
        vm.warp(block.timestamp + 10);
        assertEq(hook.currentFee(id), ONE);
        vm.warp(block.timestamp + 1_000);
        assertEq(hook.currentFee(id), ONE);
    }

    function test_sniperPaysTheOpening_launcherDoesNot() public {
        address token = _launch(alice, 1 ether, bytes32(uint256(4)), _terms(), _noRoutes());
        uint256 launcherGot = IB20(token).balanceOf(alice);
        uint256 sniperGot = _buy(bob, token, 1 ether);
        // the sniper paid ~50%; the launcher, buying first at the same price, ~1%
        assertLt(sniperGot, launcherGot * 6 / 10);
    }

    function test_tieredSells() public {
        LaunchHookV4.Terms memory t = _plain();
        t.tieredSells = true;
        address token = _launch(alice, 0, bytes32(uint256(5)), t, _noRoutes());
        PoolId id = _id(token);
        bool tokenIs1 = hook.pools(id).tokenIs1;
        bool sellDir = !tokenIs1;
        // buys pay the fee whatever the size
        assertEq(hook.feeFor(id, tokenIs1, -int256(SUPPLY / 10)), ONE);
        // an exact-output sell is not tiered
        assertEq(hook.feeFor(id, sellDir, int256(SUPPLY / 10)), ONE);
        // small, above 0.5%, above 1%
        assertEq(hook.feeFor(id, sellDir, -int256(SUPPLY / 1_000)), ONE);
        assertEq(hook.feeFor(id, sellDir, -int256(SUPPLY * 6 / 1_000)), ONE * 2);
        assertEq(hook.feeFor(id, sellDir, -int256(SUPPLY * 2 / 100)), ONE * 3);
        // not tiered: a large sell pays the fee
        address flat = _launch(alice, 0, bytes32(uint256(6)), _plain(), _noRoutes());
        assertEq(hook.feeFor(_id(flat), !hook.pools(_id(flat)).tokenIs1, -int256(SUPPLY / 10)), ONE);
    }

    function test_tiers_neverLowerTheOpening() public {
        LaunchHookV4.Terms memory t = _terms();
        t.tieredSells = true;
        address token = _launch(alice, 0, bytes32(uint256(7)), t, _noRoutes());
        PoolId id = _id(token);
        // at second 0 the opening (50%) is above 3x the fee: the opening wins
        assertEq(hook.feeFor(id, !hook.pools(id).tokenIs1, -int256(SUPPLY / 10)), 500_000);
    }

    function test_aLargeSell_paysTheTierThroughThePool() public {
        LaunchHookV4.Terms memory t = _plain();
        t.tieredSells = true;
        address token = _launch(alice, 20 ether, bytes32(uint256(8)), t, _noRoutes());
        uint256 held = IB20(token).balanceOf(alice);
        assertGt(held, SUPPLY / 100);
        uint256 before = alice.balance;
        _sell(alice, token, held);
        assertGt(alice.balance, before);
    }

    // ───────────────────────────────────────────────────────────── the launch limit

    function _limited() internal pure returns (LaunchHookV4.Terms memory t) {
        t = _plain();
        t.limitBps = 100; // 1% of the supply per buy
        t.limitSecs = 300;
    }

    function test_limit_refusesABigBuy_allowsASmallOne_thenLifts() public {
        address token = _launch(alice, 0, bytes32(uint256(10)), _limited(), _noRoutes());
        assertGt(_buy(bob, token, 0.001 ether), 0);
        vm.expectRevert();
        this.buyAs(bob, token, 10 ether);
        vm.warp(block.timestamp + 300);
        assertGt(_buy(bob, token, 10 ether), SUPPLY / 100);
    }

    /// the LP router refunds unspent ETH here
    receive() external payable {}

    function buyAs(address who, address token, uint256 amountIn) external {
        _buy(who, token, amountIn);
    }

    function test_limit_neverStopsASell_orTheLaunchersFirstBuy() public {
        address token = _launch(alice, 10 ether, bytes32(uint256(11)), _limited(), _noRoutes());
        uint256 held = IB20(token).balanceOf(alice);
        // the launcher's own first buy, through the factory, was over the limit and went through
        assertGt(held, SUPPLY / 100);
        _sell(alice, token, held);
        assertEq(IB20(token).balanceOf(alice), 0);
    }

    function test_limit_onTheOtherSide() public {
        bytes32 salt = _saltFor(alice, address(stock), false);
        vm.startPrank(alice);
        address token = factory.launch(_p(salt, address(stock), 0, _limited(), _noRoutes(), address(0)));
        vm.stopPrank();
        assertGt(_buy(bob, token, 1e6), 0);
        vm.expectRevert();
        this.buyAs(bob, token, 500e8);
    }

    // ───────────────────────────────────────────────────────────── liquidity

    function test_onlyTheFactoryAddsLiquidity_duringTheOpening() public {
        address token = _launch(alice, 20 ether, bytes32(uint256(12)), _terms(), _noRoutes());
        PoolKey memory key = _key(token);
        ModifyLiquidityParams memory mp =
            ModifyLiquidityParams({tickLower: -887_200, tickUpper: 887_200, liquidityDelta: 1e6, salt: bytes32(0)});
        vm.deal(address(this), 10 ether);
        IB20(token).approve(address(lpRouter), type(uint256).max);
        uint256 held = IB20(token).balanceOf(alice);
        vm.prank(alice);
        IB20(token).transfer(address(this), held);
        vm.expectRevert();
        lpRouter.modifyLiquidity{value: 1 ether}(key, mp, "");
        vm.warp(block.timestamp + 15);
        lpRouter.modifyLiquidity{value: 1 ether}(key, mp, "");
    }

    // ───────────────────────────────────────────────────────────── collecting along the routes

    function test_collect_paysEveryRoute_ethSide() public {
        address token = _launch(alice, 0, bytes32(uint256(13)), _plain(), _mixed());
        _buy(bob, token, 10 ether);
        uint256 a0 = alice.balance;
        uint256 p0 = protocol.balance;
        (uint256 amount0, uint256 amount1) = factory.collect(token);
        uint256 ethFee = token > address(0) ? amount0 : amount1;
        assertGt(ethFee, 0);
        uint256 creatorSide = ethFee * 8_000 / 10_000;
        assertEq(protocol.balance - p0, ethFee - creatorSide);
        assertEq(rewards.balance, creatorSide * 2_500 / 10_000);
        assertEq(team.balance, creatorSide * 1_000 / 10_000);
        assertEq(factory.burnable(token), creatorSide * 2_500 / 10_000);
        assertEq(alice.balance - a0, creatorSide - 2 * (creatorSide * 2_500 / 10_000) - creatorSide * 1_000 / 10_000);
    }

    function test_collect_coinSide_burnsAtOnce() public {
        address token = _launch(alice, 5 ether, bytes32(uint256(14)), _plain(), _mixed());
        uint256 held = IB20(token).balanceOf(alice);
        _sell(alice, token, held / 2);
        uint256 deadBefore = IB20(token).balanceOf(DEAD);
        (uint256 amount0, uint256 amount1) = factory.collect(token);
        uint256 coinFee = token > address(0) ? amount1 : amount0;
        assertGt(coinFee, 0);
        uint256 creatorSide = coinFee * 8_000 / 10_000;
        assertEq(IB20(token).balanceOf(DEAD) - deadBefore, creatorSide * 2_500 / 10_000);
        assertEq(IB20(token).balanceOf(rewards), creatorSide * 2_500 / 10_000);
    }

    function test_collect_withNoRoutes_isV3s8020() public {
        address token = _launch(alice, 0, bytes32(uint256(15)), _plain(), _noRoutes());
        _buy(bob, token, 1 ether);
        uint256 a0 = alice.balance;
        factory.collect(token);
        assertEq(factory.burnable(token), 0);
        assertGt(alice.balance, a0);
        // nothing to collect: no payouts, no revert
        factory.collect(token);
    }

    function test_collect_unknownToken() public {
        vm.expectRevert(LaunchFactoryV4.NotLaunched.selector);
        factory.collect(address(0xC0FFEE));
    }

    function test_collect_aRefusedRoute_waitsInOwed() public {
        Taker4 taker = new Taker4();
        LaunchFactoryV4.Routes memory r =
            LaunchFactoryV4.Routes({burnBps: 0, rewardsBps: 0, walletBps: 5_000, rewards: address(0), wallet: address(taker)});
        address token = _launch(alice, 0, bytes32(uint256(16)), _plain(), r);
        _buy(bob, token, 1 ether);
        factory.collect(token);
        Currency eth = Currency.wrap(address(0));
        uint256 owed = factory.owed(address(taker), eth);
        assertGt(owed, 0);
        vm.expectRevert(LaunchFactoryV4.TransferFailed.selector);
        taker.withdrawFrom(factory, eth);
        taker.openUp();
        taker.withdrawFrom(factory, eth);
        assertEq(address(taker).balance, owed);
        vm.expectRevert(LaunchFactoryV4.NothingOwed.selector);
        taker.withdrawFrom(factory, eth);
    }

    function test_collect_assetPayouts_noReturnAndRefused() public {
        OddToken4 odd = new OddToken4();
        odd.mint(alice, 1e24);
        odd.mint(bob, 1e24);
        vm.prank(admin);
        factory.setQuote(address(odd), true, START);
        LaunchFactoryV4.Routes memory r =
            LaunchFactoryV4.Routes({burnBps: 0, rewardsBps: 1_000, walletBps: 0, rewards: rewards, wallet: address(0)});
        vm.prank(alice);
        address token = factory.launch(_p(bytes32(uint256(1)), address(odd), 0, _plain(), r, address(0)));
        vm.startPrank(bob);
        odd.approve(address(router), 1e20);
        vm.stopPrank();
        _buy(bob, token, 1e20);
        odd.setMode(OddToken4.Mode.NoReturn);
        odd.refuse(rewards, true);
        factory.collect(token);
        assertGt(factory.owed(rewards, Currency.wrap(address(odd))), 0);
        assertGt(odd.balanceOf(protocol), 0);
    }

    function test_collect_aGasBurningRoute_cannotHoldTheOthersHostage() public {
        GasBurner4 burner = new GasBurner4();
        LaunchFactoryV4.Routes memory r =
            LaunchFactoryV4.Routes({burnBps: 0, rewardsBps: 5_000, walletBps: 0, rewards: address(burner), wallet: address(0)});
        address token = _launch(alice, 0, bytes32(uint256(21)), _plain(), r);
        _buy(bob, token, 1 ether);
        uint256 p0 = protocol.balance;
        uint256 a0 = alice.balance;
        factory.collect{gas: 2_000_000}(token);
        assertGt(protocol.balance, p0);
        assertGt(alice.balance, a0);
        assertGt(factory.owed(address(burner), Currency.wrap(address(0))), 0);
    }

    function test_collect_cannotBeReentered() public {
        Reenterer4 r = new Reenterer4();
        LaunchFactoryV4.Routes memory routes =
            LaunchFactoryV4.Routes({burnBps: 0, rewardsBps: 0, walletBps: 5_000, rewards: address(0), wallet: address(r)});
        address token = _launch(alice, 0, bytes32(uint256(17)), _plain(), routes);
        r.arm(factory, token);
        _buy(bob, token, 1 ether);
        factory.collect(token);
        // the reentering push failed, so its share waits as owed rather than reentering
        assertGt(factory.owed(address(r), Currency.wrap(address(0))), 0);
        vm.store(address(factory), bytes32(LOCK_SLOT), bytes32(uint256(2)));
        vm.expectRevert(LaunchFactoryV4.Reentrancy.selector);
        factory.collect(token);
    }

    // ───────────────────────────────────────────────────────────── burning the quote side

    function test_burn_spendsBurnableOnTheCoin() public {
        address token = _launch(alice, 0, bytes32(uint256(18)), _plain(), _mixed());
        _buy(bob, token, 10 ether);
        factory.collect(token);
        uint256 waiting = factory.burnable(token);
        assertGt(waiting, 0);
        uint256 deadBefore = IB20(token).balanceOf(DEAD);
        vm.prank(protocol);
        uint256 tokens = factory.burn(token, waiting / 2, 1);
        assertEq(IB20(token).balanceOf(DEAD) - deadBefore, tokens);
        assertEq(factory.burnable(token), waiting - waiting / 2);
        vm.prank(protocol);
        factory.burn(token, waiting - waiting / 2, 0);
        assertEq(factory.burnable(token), 0);
    }

    function test_burn_refusals() public {
        vm.expectRevert(LaunchFactoryV4.NotLaunched.selector);
        factory.burn(address(0xC0FFEE), 1, 0);
        address token = _launch(alice, 0, bytes32(uint256(19)), _plain(), _mixed());
        _buy(bob, token, 10 ether);
        factory.collect(token);
        uint256 waiting = factory.burnable(token);
        vm.prank(bob);
        vm.expectRevert(LaunchFactoryV4.NotAllowed.selector);
        factory.burn(token, 1, 0);
        // not even the coin's own creator recipient: only the protocol recipient names the price (review V2)
        vm.prank(alice);
        vm.expectRevert(LaunchFactoryV4.NotAllowed.selector);
        factory.burn(token, 1, 0);
        vm.startPrank(protocol);
        vm.expectRevert(LaunchFactoryV4.OverBurnable.selector);
        factory.burn(token, 0, 0);
        vm.expectRevert(LaunchFactoryV4.OverBurnable.selector);
        factory.burn(token, waiting + 1, 0);
        vm.expectRevert(LaunchFactoryV4.TooLittle.selector);
        factory.burn(token, waiting, type(uint256).max);
        vm.stopPrank();
    }

    function test_burn_onAStockPair() public {
        address token = _launchOn(alice, address(stock), 0, false, _mixed());
        _buy(bob, token, 100e8);
        factory.collect(token);
        uint256 waiting = factory.burnable(token);
        assertGt(waiting, 0);
        vm.prank(protocol);
        assertGt(factory.burn(token, waiting, 1), 0);
    }

    // ───────────────────────────────────────────────────────────── roles (v3's)

    function test_creatorRecipient() public {
        address token = _launch(alice, 0, bytes32(uint256(20)), _plain(), _noRoutes());
        vm.expectRevert(LaunchFactoryV4.NotLaunched.selector);
        factory.setCreatorRecipient(address(0xC0FFEE), bob);
        vm.prank(bob);
        vm.expectRevert(LaunchFactoryV4.NotAllowed.selector);
        factory.setCreatorRecipient(token, bob);
        vm.prank(alice);
        vm.expectRevert(LaunchFactoryV4.ZeroAddress.selector);
        factory.setCreatorRecipient(token, address(0));
        vm.prank(alice);
        factory.setCreatorRecipient(token, bob);
        assertEq(factory.launches(token).creatorRecipient, bob);
    }

    function test_protocolRecipient_twoSteps() public {
        vm.expectRevert(LaunchFactoryV4.NotAllowed.selector);
        factory.proposeProtocolRecipient(bob);
        vm.prank(protocol);
        factory.proposeProtocolRecipient(bob);
        vm.prank(alice);
        vm.expectRevert(LaunchFactoryV4.NotAllowed.selector);
        factory.acceptProtocolRecipient();
        vm.prank(bob);
        factory.acceptProtocolRecipient();
        assertEq(factory.protocolRecipient(), bob);
        assertEq(factory.pendingProtocolRecipient(), address(0));
    }

    function test_quoteAdmin_twoSteps_andSetQuote() public {
        vm.expectRevert(LaunchFactoryV4.NotAllowed.selector);
        factory.setQuote(address(stock), false, 0);
        vm.prank(admin);
        vm.expectRevert(LaunchFactoryV4.BadStartTick.selector);
        factory.setQuote(address(stock), true, 7);
        vm.prank(admin);
        factory.setQuote(address(stock), false, 0);
        (bool on,) = factory.quotes(address(stock));
        assertFalse(on);
        vm.expectRevert(LaunchFactoryV4.NotAllowed.selector);
        factory.proposeQuoteAdmin(bob);
        vm.prank(admin);
        factory.proposeQuoteAdmin(bob);
        vm.expectRevert(LaunchFactoryV4.NotAllowed.selector);
        factory.acceptQuoteAdmin();
        vm.prank(bob);
        factory.acceptQuoteAdmin();
        assertEq(factory.quoteAdmin(), bob);
    }

    function test_onlyThePoolManager_callsBackOrSendsEth() public {
        vm.expectRevert(LaunchFactoryV4.NotPoolManager.selector);
        factory.unlockCallback("");
        vm.expectRevert(LaunchFactoryV4.NotPoolManager.selector);
        payable(address(factory)).transfer(1);
    }

    /// No function in the factory can remove liquidity: the only modifyLiquidity calls add or poke.
    function test_noCodePathRemovesLiquidity() public view {
        string memory src = vm.readFile("src/LaunchFactoryV4.sol");
        assertEq(_count(src, "modifyLiquidity("), 2);
        assertEq(_count(src, "_params(token, 0)"), 1);
        assertEq(_count(src, "_params(token, int256(uint256(liquidity)))"), 1);
    }

    function _count(string memory hay, string memory needle) internal pure returns (uint256 n) {
        bytes memory h = bytes(hay);
        bytes memory d = bytes(needle);
        for (uint256 i; i + d.length <= h.length; i++) {
            bool hit = true;
            for (uint256 j; j < d.length; j++) {
                if (h[i + j] != d[j]) {
                    hit = false;
                    break;
                }
            }
            if (hit) n++;
        }
    }
}

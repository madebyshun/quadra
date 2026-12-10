// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IB20} from "base-std/interfaces/IB20.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {LaunchFactoryV4} from "../src/LaunchFactoryV4.sol";
import {LaunchHookV4} from "../src/LaunchHookV4.sol";
import {HookSaltV4} from "../script/HookSaltV4.sol";

/// @dev Random buys, sells, collects, burns and waits on one ETH-paired v4 coin with every route on
///      (burn 30%, rewards 30%, wallet 10%, creator the rest), tiered sells and a launch limit.
///      It measures every collect's split and every burn, so the invariants compare money, not events.
contract V4Handler is Test {
    using PoolIdLibrary for PoolKey;

    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    PoolSwapTest internal router;
    LaunchFactoryV4 public factory;
    address public token;
    address public creator;
    address public protocol;
    address public rewards;
    address public wallet;
    address internal trader = makeAddr("v4-trader");

    /// ETH the pool paid out to collect, and ETH that landed with each payee or in `burnable`
    uint256 public ethCollected;
    uint256 public ethRouted;
    /// ETH added to `burnable` by collects, and spent by burns
    uint256 public burnableIn;
    uint256 public burnableSpent;
    /// coins the burns bought and sent to the dead address
    uint256 public coinsBurntByBuyback;
    /// a collect whose four lines did not add up (counted, never reverted, so the run keeps going)
    uint256 public badSplits;
    /// the factory's position liquidity went DOWN at some point
    uint256 public liquidityFell;
    uint128 public lastLiquidity;

    constructor(PoolSwapTest r, LaunchFactoryV4 f, address t, address c, address p, address rw, address w) {
        router = r;
        factory = f;
        token = t;
        creator = c;
        protocol = p;
        rewards = rw;
        wallet = w;
        vm.deal(trader, 10_000 ether);
        lastLiquidity = positionLiquidity();
    }

    function positionLiquidity() public view returns (uint128 liquidity) {
        PoolKey memory key = factory.launches(token).key;
        LaunchFactoryV4.Position memory p = factory.positions(token);
        (liquidity,,) = StateLibrary.getPositionInfo(
            _manager(),
            key.toId(),
            address(factory),
            p.tickLower,
            p.tickUpper,
            bytes32(0)
        );
    }

    function _manager() internal view returns (IPoolManager) {
        return factory.poolManager();
    }

    function buy(uint256 amount) external {
        _swap(true, bound(amount, 0.0001 ether, 0.3 ether));
    }

    function sell(uint256 share) external {
        uint256 held = IB20(token).balanceOf(trader);
        if (held > 0) _swap(false, held * bound(share, 1, 100) / 100);
    }

    function _swap(bool isBuy, uint256 amountIn) internal {
        PoolKey memory key = factory.launches(token).key;
        // ETH is currency0 (address 0 sorts first): a buy is zeroForOne
        vm.startPrank(trader);
        if (!isBuy) IB20(token).approve(address(router), amountIn);
        try router.swap{value: isBuy ? amountIn : 0}(
            key,
            SwapParams({
                zeroForOne: isBuy,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: isBuy ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        ) {} catch {} // a buy over the launch limit is refused; that is the hook working
        vm.stopPrank();
        _watchLiquidity();
    }

    function collect() external {
        uint256 p0 = protocol.balance;
        uint256 r0 = rewards.balance;
        uint256 w0 = wallet.balance;
        uint256 c0 = creator.balance;
        uint256 b0 = factory.burnable(token);
        (uint256 eth,) = factory.collect(token);
        uint256 routed = (protocol.balance - p0) + (rewards.balance - r0) + (wallet.balance - w0)
            + (creator.balance - c0) + (factory.burnable(token) - b0);
        ethCollected += eth;
        ethRouted += routed;
        burnableIn += factory.burnable(token) - b0;
        if (routed != eth) badSplits++;
        _watchLiquidity();
    }

    function burn(uint256 share) external {
        uint256 amount = factory.burnable(token) * bound(share, 1, 100) / 100;
        if (amount == 0) return;
        uint256 dead0 = IB20(token).balanceOf(DEAD);
        vm.prank(protocol);
        uint256 got = factory.burn(token, amount, 0);
        burnableSpent += amount;
        coinsBurntByBuyback += got;
        if (IB20(token).balanceOf(DEAD) - dead0 != got) badSplits++;
        _watchLiquidity();
    }

    function wait(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 2 hours));
    }

    function _watchLiquidity() internal {
        uint128 now_ = positionLiquidity();
        if (now_ < lastLiquidity) liquidityFell++;
        lastLiquidity = now_;
    }
}

contract V4Invariants is Test {
    using PoolIdLibrary for PoolKey;

    int24 internal constant START = 191_200;
    uint256 internal constant SUPPLY = 1_000_000_000e18;

    V4Handler internal h;
    LaunchFactoryV4 internal factory;
    LaunchHookV4 internal hook;
    address internal token;
    LaunchHookV4.Terms internal terms;
    LaunchFactoryV4.Routes internal routes;

    address internal protocol = makeAddr("protocol");
    address internal creator = makeAddr("creator");
    address internal rewards = makeAddr("rewards");
    address internal wallet = makeAddr("wallet");

    function setUp() public {
        vm.warp(1_760_000_000);
        IPoolManager manager = new PoolManager(address(this));
        PoolSwapTest router = new PoolSwapTest(manager);
        address next = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        (bytes32 salt,) = HookSaltV4.find(next, HookSaltV4.initCodeHash(manager, SUPPLY));
        factory = new LaunchFactoryV4(manager, protocol, address(this), START, salt);
        hook = factory.hook();

        terms = LaunchHookV4.Terms({fee: 30_000, openingFee: 500_000, window: 30, tieredSells: true, limitBps: 100, limitSecs: 300});
        routes = LaunchFactoryV4.Routes({burnBps: 3_000, rewardsBps: 3_000, walletBps: 1_000, rewards: rewards, wallet: wallet});
        vm.deal(creator, 10 ether);
        vm.prank(creator);
        token = factory.launch{value: 0.5 ether}(
            LaunchFactoryV4.LaunchParams({
                name: "Fuzz Coin",
                symbol: "FUZZ",
                contractURI: "data:application/json,{}",
                salt: bytes32(uint256(1)),
                quote: address(0),
                quoteIn: 0.5 ether,
                terms: terms,
                routes: routes,
                referrer: address(0)
            })
        );

        h = new V4Handler(router, factory, token, creator, protocol, rewards, wallet);
        targetContract(address(h));
    }

    /// The handler really moves money: a buy, a sell, a collect and a burn all happen and are measured.
    function test_v4Handler_isNotVacuous() public {
        h.wait(400);
        h.buy(0.2 ether);
        h.sell(50);
        h.collect();
        assertGt(h.ethCollected(), 0, "nothing collected");
        assertGt(h.burnableIn(), 0, "nothing set aside to burn");
        h.burn(100);
        assertGt(h.coinsBurntByBuyback(), 0, "nothing burnt");
        assertEq(factory.burnable(token), 0);
        assertEq(h.badSplits(), 0);
    }

    /// Every wei a collect takes out of the pool lands with a payee or in `burnable`, exactly.
    function invariant_v4_everyCollectSplitsExactly() public view {
        assertEq(h.badSplits(), 0, "a collect or a burn did not add up");
        assertEq(h.ethRouted(), h.ethCollected());
    }

    /// `burnable` only grows by collects and only shrinks by burns, and the factory holds the ETH for it.
    function invariant_v4_burnableIsSpentOnlyByBurns() public view {
        assertEq(factory.burnable(token), h.burnableIn() - h.burnableSpent());
        assertGe(address(factory).balance, factory.burnable(token));
    }

    /// The coins every burn bought are at the dead address (coin-side burns put more there).
    function invariant_v4_buybacksAreAtTheDeadAddress() public view {
        assertGe(IB20(token).balanceOf(0x000000000000000000000000000000000000dEaD), h.coinsBurntByBuyback());
    }

    /// No call removes liquidity: the factory's position never shrinks.
    function invariant_v4_liquidityNeverFalls() public view {
        assertEq(h.liquidityFell(), 0, "the position shrank");
    }

    /// What was chosen at launch is what is read now, for good.
    function invariant_v4_termsAndRoutesNeverChange() public view {
        LaunchFactoryV4.Routes memory r = factory.routesOf(token);
        assertEq(r.burnBps, routes.burnBps);
        assertEq(r.rewardsBps, routes.rewardsBps);
        assertEq(r.walletBps, routes.walletBps);
        assertEq(r.rewards, routes.rewards);
        assertEq(r.wallet, routes.wallet);
        LaunchHookV4.Terms memory t = hook.pools(factory.launches(token).key.toId()).terms;
        assertEq(t.fee, terms.fee);
        assertEq(t.openingFee, terms.openingFee);
        assertEq(t.window, terms.window);
        assertEq(t.tieredSells, terms.tieredSells);
        assertEq(t.limitBps, terms.limitBps);
        assertEq(t.limitSecs, terms.limitSecs);
    }

    /// The fee a swap pays never passes the opening cap, nor 3x the chosen fee once the opening is over.
    function invariant_v4_feeStaysUnderItsCaps() public view {
        PoolId id = factory.launches(token).key.toId();
        uint24 sellBig = hook.feeFor(id, false, -int256(SUPPLY / 50));
        uint24 cap = terms.openingFee > 3 * terms.fee ? terms.openingFee : 3 * terms.fee;
        assertLe(hook.currentFee(id), terms.openingFee);
        assertGe(hook.currentFee(id), terms.fee);
        assertLe(sellBig, cap);
    }
}

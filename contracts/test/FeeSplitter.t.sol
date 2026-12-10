// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IB20} from "base-std/interfaces/IB20.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {LaunchFactoryV3} from "../src/LaunchFactoryV3.sol";
import {FeeSplitter, FeeSplitterFactory, ISplitterLaunchpad} from "../src/FeeSplitter.sol";
import {HookSalt} from "../script/HookSalt.sol";

/// @dev Refuses ETH until opened, so a refused payout can later be withdrawn.
contract SplitRefuser {
    bool public open;

    function openUp() external {
        open = true;
    }

    function take(FeeSplitter s, address currency) external {
        s.withdraw(currency);
    }

    receive() external payable {
        require(open, "closed");
    }
}

/// @dev Burns all the gas it is given.
contract SplitGasBurner {
    receive() external payable {
        while (true) {}
    }
}

/// @dev Calls back into the splitter from the payment it receives.
contract SplitReenterer {
    FeeSplitter public s;

    function arm(FeeSplitter splitter) external {
        s = splitter;
    }

    receive() external payable {
        s.distribute(address(0));
    }
}

/// @dev An ERC-20 whose transfers can return nothing, false, or refuse one recipient; balanceOf can be broken.
contract SplitToken {
    enum Mode {
        Normal,
        NoReturn,
        ReturnsFalse,
        NoBalance
    }

    Mode public mode;
    mapping(address => bool) public refuses;
    mapping(address => uint256) internal _bal;

    function setMode(Mode m) external {
        mode = m;
    }

    function refuse(address to, bool yes) external {
        refuses[to] = yes;
    }

    function mint(address to, uint256 amount) external {
        _bal[to] += amount;
    }

    function balanceOf(address who) external view returns (uint256) {
        if (mode == Mode.NoBalance) revert("no");
        return _bal[who];
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        if (mode == Mode.ReturnsFalse || refuses[to]) return false;
        _bal[msg.sender] -= amount;
        _bal[to] += amount;
        if (mode == Mode.NoReturn) {
            assembly {
                return(0, 0)
            }
        }
        return true;
    }
}

/// @dev A launchpad that owes the splitter ETH and pays it on `withdraw`.
contract OwingLaunchpad is ISplitterLaunchpad {
    function withdraw(Currency) external {
        (bool ok,) = msg.sender.call{value: address(this).balance}("");
        require(ok);
    }

    receive() external payable {}
}

contract FeeSplitterTest is Test {
    FeeSplitterFactory internal maker;
    address internal a = makeAddr("a");
    address internal b = makeAddr("b");
    address internal c = makeAddr("c");

    function setUp() public {
        maker = new FeeSplitterFactory();
    }

    function _list(address x, address y) internal pure returns (address[] memory p) {
        p = new address[](2);
        (p[0], p[1]) = (x, y);
    }

    function _shares(uint16 x, uint16 y) internal pure returns (uint16[] memory s) {
        s = new uint16[](2);
        (s[0], s[1]) = (x, y);
    }

    function _make(address x, address y, uint16 sx, uint16 sy) internal returns (FeeSplitter) {
        return FeeSplitter(payable(maker.create(_list(x, y), _shares(sx, sy), bytes32(uint256(1)))));
    }

    // ───────────────────────────────────────────────────────────── making one

    function test_create_isWherePredicted_andKeepsItsPayees() public {
        address predicted = maker.predict(address(this), _list(a, b), _shares(7_000, 3_000), bytes32(uint256(1)));
        FeeSplitter s = _make(a, b, 7_000, 3_000);
        assertEq(address(s), predicted);
        assertTrue(maker.made(address(s)));
        assertFalse(maker.made(a));
        (address[] memory p, uint16[] memory sh) = s.payees();
        assertEq(p[0], a);
        assertEq(p[1], b);
        assertEq(sh[0], 7_000);
        assertEq(sh[1], 3_000);
        // another creator with the same salt gets another address
        assertTrue(maker.predict(b, _list(a, b), _shares(7_000, 3_000), bytes32(uint256(1))) != predicted);
    }

    function test_badPayees_areRefused() public {
        address[] memory none = new address[](0);
        uint16[] memory noShares = new uint16[](0);
        vm.expectRevert(FeeSplitter.BadPayees.selector);
        maker.create(none, noShares, 0);
        address[] memory nine = new address[](9);
        uint16[] memory nineShares = new uint16[](9);
        vm.expectRevert(FeeSplitter.BadPayees.selector);
        maker.create(nine, nineShares, 0);
        vm.expectRevert(FeeSplitter.BadPayees.selector);
        maker.create(_list(a, b), new uint16[](1), 0);
        vm.expectRevert(FeeSplitter.BadPayees.selector);
        maker.create(_list(address(0), b), _shares(5_000, 5_000), 0);
        vm.expectRevert(FeeSplitter.BadPayees.selector);
        maker.create(_list(a, b), _shares(10_000, 0), 0);
        vm.expectRevert(FeeSplitter.BadPayees.selector);
        maker.create(_list(a, a), _shares(5_000, 5_000), 0);
        vm.expectRevert(FeeSplitter.BadPayees.selector);
        maker.create(_list(a, b), _shares(5_000, 4_999), 0);
    }

    // ───────────────────────────────────────────────────────────── ETH

    function test_distribute_splitsEth_lastTakesTheRounding() public {
        FeeSplitter s = _make(a, b, 3_333, 6_667);
        vm.deal(address(s), 1_000_001);
        assertEq(s.pending(address(0)), 1_000_001);
        assertEq(s.distribute(address(0)), 1_000_001);
        assertEq(a.balance, 333_300);
        assertEq(b.balance, 666_701);
        assertEq(address(s).balance, 0);
        // nothing waiting: a no-op
        assertEq(s.distribute(address(0)), 0);
    }

    function test_aRefusingPayee_waitsInOwed_andWithdrawsLater() public {
        SplitRefuser r = new SplitRefuser();
        FeeSplitter s = _make(address(r), b, 5_000, 5_000);
        vm.deal(address(s), 1 ether);
        s.distribute(address(0));
        assertEq(b.balance, 0.5 ether);
        assertEq(s.owed(address(r), address(0)), 0.5 ether);
        assertEq(s.owedTotal(address(0)), 0.5 ether);
        // what is owed is never split again
        assertEq(s.pending(address(0)), 0);
        assertEq(s.distribute(address(0)), 0);
        // still closed: the withdrawal fails loudly and nothing moves
        vm.expectRevert(FeeSplitter.TransferFailed.selector);
        r.take(s, address(0));
        r.openUp();
        r.take(s, address(0));
        assertEq(address(r).balance, 0.5 ether);
        assertEq(s.owedTotal(address(0)), 0);
        vm.expectRevert(FeeSplitter.NothingOwed.selector);
        r.take(s, address(0));
    }

    function test_aGasBurningPayee_cannotHoldTheOthersHostage() public {
        SplitGasBurner g = new SplitGasBurner();
        FeeSplitter s = _make(address(g), b, 5_000, 5_000);
        vm.deal(address(s), 1 ether);
        s.distribute{gas: 1_000_000}(address(0));
        assertEq(b.balance, 0.5 ether);
        assertEq(s.owed(address(g), address(0)), 0.5 ether);
    }

    function test_distribute_cannotBeReentered() public {
        SplitReenterer r = new SplitReenterer();
        FeeSplitter s = _make(address(r), b, 5_000, 5_000);
        r.arm(s);
        vm.deal(address(s), 1 ether);
        s.distribute(address(0));
        // the re-entry reverted inside the payee, so its share waits; b was paid
        assertEq(s.owed(address(r), address(0)), 0.5 ether);
        assertEq(b.balance, 0.5 ether);
    }

    function test_theLock_refusesEveryEntry() public {
        FeeSplitter s = _make(a, b, 5_000, 5_000);
        // slot 4 is `_locked` (base-forge inspect storageLayout); held, every guarded call refuses
        assertEq(uint256(vm.load(address(s), bytes32(uint256(4)))), 1);
        vm.store(address(s), bytes32(uint256(4)), bytes32(uint256(2)));
        vm.expectRevert(FeeSplitter.Reentrancy.selector);
        s.distribute(address(0));
        vm.expectRevert(FeeSplitter.Reentrancy.selector);
        s.withdraw(address(0));
        vm.expectRevert(FeeSplitter.Reentrancy.selector);
        s.pullFrom(ISplitterLaunchpad(address(0)), Currency.wrap(address(0)));
    }

    // ───────────────────────────────────────────────────────────── tokens

    function test_tokens_splitAcrossEveryTransferShape() public {
        SplitToken t = new SplitToken();
        FeeSplitter s = _make(a, b, 2_500, 7_500);
        t.mint(address(s), 1_000);
        s.distribute(address(t));
        assertEq(t.balanceOf(a), 250);
        assertEq(t.balanceOf(b), 750);

        t.setMode(SplitToken.Mode.NoReturn);
        t.mint(address(s), 100);
        s.distribute(address(t));
        assertEq(t.balanceOf(b), 825);

        t.setMode(SplitToken.Mode.ReturnsFalse);
        t.mint(address(s), 100);
        s.distribute(address(t));
        assertEq(s.owed(a, address(t)), 25);
        assertEq(s.owed(b, address(t)), 75);
        vm.prank(a);
        vm.expectRevert(FeeSplitter.TransferFailed.selector);
        s.withdraw(address(t));

        t.setMode(SplitToken.Mode.Normal);
        vm.prank(a);
        s.withdraw(address(t));
        assertEq(t.balanceOf(a), 300);

        t.refuse(b, true);
        t.mint(address(s), 4);
        s.distribute(address(t));
        assertEq(s.owed(b, address(t)), 78);
    }

    function test_aTokenWithNoReadableBalance_hasNothingPending() public {
        SplitToken t = new SplitToken();
        FeeSplitter s = _make(a, b, 5_000, 5_000);
        t.mint(address(s), 10);
        t.setMode(SplitToken.Mode.NoBalance);
        assertEq(s.pending(address(t)), 0);
        assertEq(s.distribute(address(t)), 0);
        // a contract with no code at all reads as nothing, too
        assertEq(s.pending(makeAddr("nothing")), 0);
    }

    // ───────────────────────────────────────────────────────────── the launchpad

    function test_pullFrom_takesWhatALaunchpadOwes() public {
        OwingLaunchpad l = new OwingLaunchpad();
        vm.deal(address(l), 2 ether);
        FeeSplitter s = _make(a, b, 5_000, 5_000);
        s.pullFrom(l, Currency.wrap(address(0)));
        assertEq(address(s).balance, 2 ether);
        s.distribute(address(0));
        assertEq(a.balance, 1 ether);
    }

    /// The whole path on a REAL LaunchFactoryV3, the real B20 precompile and a real PoolManager: a coin's
    /// creator hands its fees to a splitter, a trade pays fees, collect pays the splitter, and it splits.
    function test_withLaunchFactoryV3_theCreatorsShareIsSplit() public {
        IPoolManager manager = new PoolManager(address(this));
        PoolSwapTest router = new PoolSwapTest(manager);
        address protocol = makeAddr("protocol");
        address creator = makeAddr("creator");
        address next = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        (bytes32 salt,) = HookSalt.find(next, HookSalt.initCodeHash(manager, 500_000, 15));
        LaunchFactoryV3 factory = new LaunchFactoryV3(manager, protocol, address(this), 191_200, 500_000, 15, salt);
        vm.warp(1_760_000_000);
        vm.deal(creator, 1 ether);
        vm.prank(creator);
        address token = factory.launch{value: 0.1 ether}("Split Cat", "SCAT", "data:application/json,{}", bytes32(uint256(1)), address(0), 0.1 ether, 10_000, address(0));

        vm.prank(creator);
        FeeSplitter s = FeeSplitter(payable(maker.create(_list(a, b), _shares(6_000, 4_000), bytes32(uint256(9)))));
        vm.prank(creator);
        factory.setCreatorRecipient(token, address(s));

        vm.warp(block.timestamp + 60);
        PoolKey memory key = factory.launches(token).key;
        address trader = makeAddr("trader");
        vm.deal(trader, 10 ether);
        vm.prank(trader);
        router.swap{value: 1 ether}(
            key,
            SwapParams({zeroForOne: true, amountSpecified: -1 ether, sqrtPriceLimitX96: TickMath.MIN_SQRT_PRICE + 1}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        uint256 p0 = protocol.balance;
        (uint256 eth,) = factory.collect(token);
        uint256 toSplitter = address(s).balance;
        assertEq(toSplitter + (protocol.balance - p0), eth);
        assertEq(toSplitter, eth * 8_000 / 10_000);
        s.distribute(address(0));
        assertEq(a.balance, toSplitter * 6_000 / 10_000);
        assertEq(a.balance + b.balance, toSplitter);
        // a sell's fee arrives in the coin itself and splits the same way
        uint256 held = IB20(token).balanceOf(trader);
        vm.startPrank(trader);
        IB20(token).approve(address(router), held / 2);
        router.swap(
            key,
            SwapParams({zeroForOne: false, amountSpecified: -int256(held / 2), sqrtPriceLimitX96: TickMath.MAX_SQRT_PRICE - 1}),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
        vm.stopPrank();
        factory.collect(token);
        uint256 coins = IB20(token).balanceOf(address(s));
        assertGt(coins, 0);
        s.distribute(token);
        assertEq(IB20(token).balanceOf(a) + IB20(token).balanceOf(b), coins);
        // and the splitter can never hand the coin on: only the recipient may, and it has no such call
        assertEq(factory.launches(token).creatorRecipient, address(s));
    }
}

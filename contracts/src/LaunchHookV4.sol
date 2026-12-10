// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "@uniswap/v4-core/src/types/BeforeSwapDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";

/// @title LaunchHookV4
///
/// @notice The Uniswap v4 hook every LaunchFactoryV4 pool uses, and nothing else. Per coin, with terms the
///         launcher chose and the factory wrote ONCE before the pool existed, it:
///         - sets each swap's LP fee: the coin's fee (0.5% to 5%, in 0.25% steps), or during the opening
///           window a straight line falling from the opening fee (up to 80%) to it (snipe protection);
///         - optionally makes large sells pay more (tiered sells): an exact-input sell above 0.5% of the
///           supply pays twice the fee, above 1% three times, never less than the opening line says;
///         - optionally caps each BUY at a share of the supply for the first minutes (the launch limit).
///           A sell is never refused, by any rule, at any time;
///         - refuses any pool its factory did not open, and any liquidity but the factory's while the
///           opening fee is falling.
///
/// @dev What it CANNOT do, by construction (as v3's LaunchHook):
///      - take anything: its address grants no return-delta permission, so it cannot move a wei of a swap
///        or a liquidity change. Every fee it sets is an LP fee earned by the factory's locked position;
///      - touch liquidity: it never calls the pool manager;
///      - change a coin's terms: no owner, no setter; `register` writes a pool once, and only the factory
///        may call it.
///      Its permissions are the bits of its own address (mined with a CREATE2 salt — script/HookSaltV4.sol):
///      beforeInitialize, beforeAddLiquidity, beforeSwap, afterSwap.
///
///      The launch limit is per TRANSACTION, said plainly: a buyer can split a buy, or use another wallet.
///      It slows the first block's bots; it does not stop a patient buyer, and nothing claims it does.
contract LaunchHookV4 {
    using PoolIdLibrary for PoolKey;

    /// @notice The fee bounds and step, in hundredths of a basis point: 0.5%, 5%, 0.25%.
    uint24 public constant FEE_MIN = 5_000;
    uint24 public constant FEE_MAX = 50_000;
    uint24 public constant FEE_STEP = 2_500;
    /// @notice The highest opening fee a launcher may choose: 80%.
    uint24 public constant OPENING_MAX = 500_000;
    /// @notice The longest opening window, in seconds.
    uint16 public constant WINDOW_MAX = 120;
    /// @notice The launch limit's bounds: 0.1% to 5% of the supply per buy, for at most an hour.
    uint16 public constant LIMIT_MIN_BPS = 10;
    uint16 public constant LIMIT_MAX_BPS = 500;
    uint32 public constant LIMIT_MAX_SECS = 3_600;
    /// @notice Tiered sells: above these shares of the supply (bps), a sell pays 2x and 3x the fee.
    uint16 public constant TIER1_BPS = 50;
    uint16 public constant TIER2_BPS = 100;

    IPoolManager public immutable poolManager;
    /// @notice The only contract that may open a pool with this hook — the one that deployed it.
    address public immutable factory;
    /// @notice Every coin's supply (the factory's TOTAL_SUPPLY), which the tiers and the limit are shares of.
    uint256 public immutable supply;

    /// @notice What a launcher chooses, checked by `check`.
    struct Terms {
        /// @notice the coin's fee, FEE_MIN..FEE_MAX in FEE_STEP steps
        uint24 fee;
        /// @notice the fee at the second the pool opens, fee..OPENING_MAX (equal to `fee` = no opening)
        uint24 openingFee;
        /// @notice seconds for the opening fee to fall to `fee`, 0..WINDOW_MAX (0 only with no opening)
        uint16 window;
        /// @notice whether large sells pay 2x / 3x
        bool tieredSells;
        /// @notice the largest buy, as bps of the supply, during the launch limit (0 = no limit)
        uint16 limitBps;
        /// @notice how long the launch limit lasts, in seconds (0 with no limit)
        uint32 limitSecs;
    }

    struct Pool {
        Terms terms;
        /// @notice the block timestamp the pool opened at; 0 for a pool this hook never opened
        uint40 openedAt;
        /// @notice whether the coin is currency1 (so a buy pays currency0)
        bool tokenIs1;
    }

    mapping(PoolId id => Pool) internal _pools;

    error NotPoolManager();
    error NotFactory();
    error BadTerms();
    error AlreadyRegistered();
    error Opening();
    error OverLaunchLimit();

    constructor(IPoolManager manager, uint256 supply_) {
        Hooks.validateHookPermissions(
            IHooks(address(this)),
            Hooks.Permissions({
                beforeInitialize: true,
                afterInitialize: false,
                beforeAddLiquidity: true,
                afterAddLiquidity: false,
                beforeRemoveLiquidity: false,
                afterRemoveLiquidity: false,
                beforeSwap: true,
                afterSwap: true,
                beforeDonate: false,
                afterDonate: false,
                beforeSwapReturnDelta: false,
                afterSwapReturnDelta: false,
                afterAddLiquidityReturnDelta: false,
                afterRemoveLiquidityReturnDelta: false
            })
        );
        poolManager = manager;
        factory = msg.sender;
        supply = supply_;
    }

    modifier onlyPoolManager() {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        _;
    }

    /// @notice Reverts unless `t` is a set of terms a launch may choose.
    function check(Terms memory t) public pure {
        if (t.fee < FEE_MIN || t.fee > FEE_MAX || t.fee % FEE_STEP != 0) revert BadTerms();
        if (t.openingFee < t.fee || t.openingFee > OPENING_MAX) revert BadTerms();
        // an opening needs a window to fall over, and a window needs an opening to fall from
        if ((t.openingFee > t.fee) != (t.window > 0) || t.window > WINDOW_MAX) revert BadTerms();
        if (t.limitBps == 0) {
            if (t.limitSecs != 0) revert BadTerms();
        } else if (t.limitBps < LIMIT_MIN_BPS || t.limitBps > LIMIT_MAX_BPS || t.limitSecs == 0 || t.limitSecs > LIMIT_MAX_SECS) {
            revert BadTerms();
        }
    }

    /// @notice Written by the factory once, just before it opens the pool: the terms, the side, and now.
    function register(PoolId id, Terms calldata t, bool tokenIs1) external {
        if (msg.sender != factory) revert NotFactory();
        if (_pools[id].openedAt != 0) revert AlreadyRegistered();
        check(t);
        _pools[id] = Pool({terms: t, openedAt: uint40(block.timestamp), tokenIs1: tokenIs1});
    }

    function pools(PoolId id) external view returns (Pool memory) {
        return _pools[id];
    }

    /// @notice The fee a swap on this pool pays now on the opening line (before any sell tier).
    function currentFee(PoolId id) public view returns (uint24) {
        Pool storage p = _pools[id];
        Terms storage t = p.terms;
        uint256 elapsed = block.timestamp - p.openedAt;
        if (elapsed >= t.window) return t.fee;
        // casting to uint24 is safe: the result lies between fee and openingFee, both at most OPENING_MAX
        // forge-lint: disable-next-line(unsafe-typecast)
        return t.fee + uint24(uint256(t.openingFee - t.fee) * (t.window - elapsed) / t.window);
    }

    /// @notice The fee a swap pays: the opening line, raised for a large exact-input sell when tiered.
    function feeFor(PoolId id, bool zeroForOne, int256 amountSpecified) public view returns (uint24 fee) {
        fee = currentFee(id);
        Pool storage p = _pools[id];
        // a sell pays the coin: currency1 when the coin is currency1, i.e. NOT zeroForOne
        bool sell = zeroForOne != p.tokenIs1;
        if (!p.terms.tieredSells || !sell || amountSpecified >= 0) return fee;
        // casting to uint256 is safe: amountSpecified is negative here, so its negation is positive
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 amount = uint256(-amountSpecified);
        uint256 tiered;
        if (amount > supply * TIER2_BPS / 10_000) tiered = uint256(p.terms.fee) * 3;
        else if (amount > supply * TIER1_BPS / 10_000) tiered = uint256(p.terms.fee) * 2;
        // casting to uint24 is safe: at most 3 x FEE_MAX = 150_000
        // forge-lint: disable-next-line(unsafe-typecast)
        if (tiered > fee) fee = uint24(tiered);
    }

    // ───────────────────────────────────────────────────────────── the pool manager's calls

    function beforeInitialize(address sender, PoolKey calldata, uint160) external view onlyPoolManager returns (bytes4) {
        if (sender != factory) revert NotFactory();
        return IHooks.beforeInitialize.selector;
    }

    function beforeAddLiquidity(address sender, PoolKey calldata key, ModifyLiquidityParams calldata, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4)
    {
        Pool storage p = _pools[key.toId()];
        if (sender != factory && block.timestamp < uint256(p.openedAt) + p.terms.window) revert Opening();
        return IHooks.beforeAddLiquidity.selector;
    }

    /// @notice The fee, overriding the pool's. The factory's own swaps (the launcher's first buy, a burn)
    ///         pay the coin's fee, never the opening line or a tier.
    function beforeSwap(address sender, PoolKey calldata key, SwapParams calldata params, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        PoolId id = key.toId();
        uint24 fee = sender == factory ? _pools[id].terms.fee : feeFor(id, params.zeroForOne, params.amountSpecified);
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, fee | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    /// @notice The launch limit: during it, a buy that took more of the coin than the limit is undone.
    ///         Measured on what the swap actually delivered, so exact-input and exact-output alike.
    function afterSwap(address sender, PoolKey calldata key, SwapParams calldata params, BalanceDelta delta, bytes calldata)
        external
        view
        onlyPoolManager
        returns (bytes4, int128)
    {
        Pool storage p = _pools[key.toId()];
        Terms storage t = p.terms;
        if (
            t.limitBps != 0 && sender != factory && params.zeroForOne == p.tokenIs1
                && block.timestamp < uint256(p.openedAt) + t.limitSecs
        ) {
            // a buy's coin leg is what the pool paid out: never negative
            int128 out = p.tokenIs1 ? delta.amount1() : delta.amount0();
            // casting to int256 is safe: supply * LIMIT_MAX_BPS / 10_000 is 5e25, far below 2^255
            // forge-lint: disable-next-line(unsafe-typecast)
            if (int256(out) > int256(supply * t.limitBps / 10_000)) revert OverLaunchLimit();
        }
        return (IHooks.afterSwap.selector, 0);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IB20} from "base-std/interfaces/IB20.sol";
import {IB20Factory} from "base-std/interfaces/IB20Factory.sol";
import {StdPrecompiles} from "base-std/StdPrecompiles.sol";
import {B20FactoryLib} from "base-std/lib/B20FactoryLib.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency, CurrencyLibrary} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";
import {LaunchHookV4} from "./LaunchHookV4.sol";

/// @title LaunchFactoryV4
///
/// @notice v3 (src/LaunchFactoryV3.sol) with a fee builder. A launch still creates a B20 token with a
///         fixed supply and NO admin, opens a Uniswap v4 pool against ETH or an enabled quote asset, and
///         puts the whole supply in as liquidity no function can take out; `collect` still splits every
///         fee 80% creator side / 20% protocol (5% of it to an approved referrer). New in v4, all of it
///         chosen at launch and FIXED for the coin's life — no setter exists for any of it:
///         - the TERMS (LaunchHookV4.Terms): the fee 0.5%..5% in 0.25% steps, the opening fee and window
///           (snipe protection), tiered sells, the launch limit;
///         - the ROUTES of the creator side (`Routes`), in bps of it:
///           burn    — coin-side fees go to 0x…dEaD at once; quote-side fees wait in `burnable` until the
///                     PROTOCOL RECIPIENT buys the coin with them in its OWN pool and sends it to 0x…dEaD
///                     (`burn`, with a minimum out: a v4 pool has no oracle, so the caller who names the
///                     price is the one party trusted not to sandwich it — as QuadraFurnace's buyAndBurn,
///                     treasury only; owner's decision 2026-12-10, review V2). Nobody can take `burnable`
///                     out any other way;
///           rewards — to one address fixed at launch (a holders' staking contract, e.g. a RevenueShare);
///           wallet  — to one address fixed at launch (a team, a treasury, a partner);
///           creator — the remainder, to the creator's recipient (handed on as in v3).
///
/// @dev Everything else is v3's: who may open a pool (only this factory, through its hook), the single-
///      sided range, the quote admin, referrers, `owed` for refused payouts, the reentrancy guard.
contract LaunchFactoryV4 is IUnlockCallback {
    using PoolIdLibrary for PoolKey;
    using CurrencyLibrary for Currency;

    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;
    /// @notice One tick spacing for every fee, so one opening tick per quote serves all of them.
    int24 public constant TICK_SPACING = 200;
    uint16 public constant CREATOR_SHARE_BPS = 8_000;
    uint16 public constant REFERRER_SHARE_BPS = 500;
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    IPoolManager public immutable poolManager;
    LaunchHookV4 public immutable hook;

    address public protocolRecipient;
    address public pendingProtocolRecipient;
    address public quoteAdmin;
    address public pendingQuoteAdmin;

    struct Quote {
        bool enabled;
        int24 startTick;
    }

    mapping(address quote => Quote) public quotes;

    /// @notice Gas an ETH payout may use. A smart wallet's receive fits; a refusal goes to `owed`.
    uint256 public constant PUSH_GAS = 100_000;

    /// @notice How the creator side of every fee is shared, in bps of it; `creator` gets the remainder.
    struct Routes {
        uint16 burnBps;
        uint16 rewardsBps;
        uint16 walletBps;
        address rewards;
        address wallet;
    }

    struct Launch {
        address creator;
        address creatorRecipient;
        PoolKey key;
    }

    struct Position {
        int24 tickLower;
        int24 tickUpper;
    }

    /// @notice Everything a launch names; one struct so the call stays readable and within the stack.
    struct LaunchParams {
        string name;
        string symbol;
        string contractURI;
        bytes32 salt;
        address quote;
        uint256 quoteIn;
        address referrer;
        LaunchHookV4.Terms terms;
        Routes routes;
    }

    mapping(address token => Launch) internal _launches;
    mapping(address token => Position) internal _positions;
    mapping(address token => Routes) internal _routes;
    mapping(address account => mapping(Currency currency => uint256 amount)) public owed;
    /// @notice Quote-side fees routed to the burn, waiting for `burn`.
    mapping(address token => uint256 amount) public burnable;

    uint256 private _locked = 1;

    mapping(address referrer => bool) public approvedReferrers;
    mapping(address token => address) public referrerOf;

    enum Op {
        Open,
        Collect,
        Burn
    }

    event Launched(
        address indexed token, address indexed creator, PoolId indexed poolId, uint256 devBuyIn, uint256 devBuyTokens
    );
    event FeesCollected(address indexed token, uint256 amount0, uint256 amount1);
    event Paid(address indexed to, Currency indexed currency, uint256 amount, bool pushed);
    event CreatorRecipientChanged(address indexed token, address indexed recipient);
    event ProtocolRecipientProposed(address indexed recipient);
    event ProtocolRecipientChanged(address indexed recipient);
    event QuoteAdminProposed(address indexed admin);
    event QuoteAdminChanged(address indexed admin);
    event QuoteSet(address indexed quote, bool enabled, int24 startTick);
    event ReferrerSet(address indexed referrer, bool approved);
    event Referred(address indexed token, address indexed referrer);
    event ReferralIgnored(address indexed token, address indexed referrer);
    /// @dev New in v4, emitted before `Launched`: the coin's terms and routes, fixed for good.
    event LaunchTerms(address indexed token, LaunchHookV4.Terms terms, Routes routes);
    /// @dev New in v4: coin burnt — `quoteIn` of the quote spent on it (0 for coin-side fees burnt as they came).
    event Burnt(address indexed token, uint256 quoteIn, uint256 tokens);

    error NotPoolManager();
    error NotLaunched();
    error NotAllowed();
    error ZeroAddress();
    error Reentrancy();
    error BadStartTick();
    error QuoteNotEnabled();
    error WrongValue();
    error NothingOwed();
    error TransferFailed();
    error BadRoutes();
    error TooLittle();
    error OverBurnable();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    /// @param hookSalt the CREATE2 salt that puts the hook at an address with exactly its permission bits,
    ///        mined against THIS contract's address (script/HookSaltV4.sol)
    constructor(IPoolManager manager, address protocol, address admin, int24 ethStartTick, bytes32 hookSalt) {
        if (address(manager) == address(0) || protocol == address(0) || admin == address(0)) revert ZeroAddress();
        _checkTick(ethStartTick);
        poolManager = manager;
        hook = new LaunchHookV4{salt: hookSalt}(manager, TOTAL_SUPPLY);
        protocolRecipient = protocol;
        quoteAdmin = admin;
        quotes[address(0)] = Quote({enabled: true, startTick: ethStartTick});
        emit QuoteSet(address(0), true, ethStartTick);
    }

    function _checkTick(int24 tick) private pure {
        if (tick % TICK_SPACING != 0 || tick <= TickMath.minUsableTick(TICK_SPACING) || tick >= TickMath.maxUsableTick(TICK_SPACING)) {
            revert BadStartTick();
        }
    }

    /// @notice Reverts unless `r` is a valid split: the three routes at most the whole, and an address for each used one.
    function checkRoutes(Routes memory r) public pure {
        if (uint256(r.burnBps) + r.rewardsBps + r.walletBps > 10_000) revert BadRoutes();
        if ((r.rewardsBps == 0) != (r.rewards == address(0))) revert BadRoutes();
        if ((r.walletBps == 0) != (r.wallet == address(0))) revert BadRoutes();
    }

    // ───────────────────────────────────────────────────────────── launching

    /// @notice Create a token, its pool and its locked liquidity, with its terms and routes; buy first with `quoteIn`.
    function launch(LaunchParams calldata p) external payable nonReentrant returns (address token) {
        Quote memory q = quotes[p.quote];
        if (!q.enabled) revert QuoteNotEnabled();
        if (msg.value != (p.quote == address(0) ? p.quoteIn : 0)) revert WrongValue();
        hook.check(p.terms);
        checkRoutes(p.routes);

        token = _create(p.name, p.symbol, p.contractURI, launchSalt(msg.sender, p.salt));
        (PoolKey memory key, bool tokenIs1) = _record(token, p.quote, q.startTick);
        hook.register(key.toId(), p.terms, tokenIs1);
        _routes[token] = p.routes;
        emit LaunchTerms(token, p.terms, p.routes);
        if (p.referrer != address(0)) {
            if (approvedReferrers[p.referrer]) {
                referrerOf[token] = p.referrer;
                emit Referred(token, p.referrer);
            } else {
                emit ReferralIgnored(token, p.referrer);
            }
        }

        (, uint256 boughtTokens) =
            abi.decode(poolManager.unlock(abi.encode(Op.Open, token, p.quoteIn, msg.sender)), (uint256, uint256));

        Currency.wrap(token).transfer(DEAD, IB20(token).balanceOf(address(this)));
        emit Launched(token, msg.sender, key.toId(), p.quoteIn, boughtTokens);
    }

    function _create(string calldata name, string calldata symbol, string calldata contractURI, bytes32 b20Salt)
        private
        returns (address)
    {
        bytes[] memory init = new bytes[](2);
        init[0] = abi.encodeCall(IB20.mint, (address(this), TOTAL_SUPPLY));
        init[1] = B20FactoryLib.encodeUpdateContractURI(contractURI);
        return StdPrecompiles.B20_FACTORY.createB20(
            IB20Factory.B20Variant.ASSET, b20Salt, B20FactoryLib.encodeAssetCreateParams(name, symbol, address(0), 18), init
        );
    }

    function _record(address token, address quote, int24 startTick) private returns (PoolKey memory key, bool tokenIs1) {
        tokenIs1 = token > quote;
        key = PoolKey({
            currency0: Currency.wrap(tokenIs1 ? quote : token),
            currency1: Currency.wrap(tokenIs1 ? token : quote),
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(hook))
        });
        _launches[token] = Launch({creator: msg.sender, creatorRecipient: msg.sender, key: key});
        _positions[token] = tokenIs1
            ? Position({tickLower: TickMath.minUsableTick(TICK_SPACING), tickUpper: startTick})
            : Position({tickLower: -startTick, tickUpper: TickMath.maxUsableTick(TICK_SPACING)});
    }

    function launchSalt(address caller, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(caller, salt));
    }

    function predictToken(address caller, bytes32 salt) external view returns (address) {
        return StdPrecompiles.B20_FACTORY.getB20Address(IB20Factory.B20Variant.ASSET, address(this), launchSalt(caller, salt));
    }

    // ───────────────────────────────────────────────────────────── quotes and referrers (v3's)

    function setQuote(address quote, bool enabled, int24 startTick) external {
        if (msg.sender != quoteAdmin) revert NotAllowed();
        if (enabled) _checkTick(startTick);
        quotes[quote] = Quote({enabled: enabled, startTick: startTick});
        emit QuoteSet(quote, enabled, startTick);
    }

    function proposeQuoteAdmin(address admin) external {
        if (msg.sender != quoteAdmin) revert NotAllowed();
        pendingQuoteAdmin = admin;
        emit QuoteAdminProposed(admin);
    }

    function acceptQuoteAdmin() external {
        if (msg.sender != pendingQuoteAdmin) revert NotAllowed();
        quoteAdmin = msg.sender;
        pendingQuoteAdmin = address(0);
        emit QuoteAdminChanged(msg.sender);
    }

    function setReferrer(address referrer, bool approved) external {
        if (msg.sender != protocolRecipient) revert NotAllowed();
        if (referrer == address(0)) revert ZeroAddress();
        approvedReferrers[referrer] = approved;
        emit ReferrerSet(referrer, approved);
    }

    // ───────────────────────────────────────────────────────────── fees

    /// @notice Collect a token's pool fees and pay them out along its routes. Anyone may call it.
    function collect(address token) external nonReentrant returns (uint256 amount0, uint256 amount1) {
        Launch storage l = _launches[token];
        if (l.creator == address(0)) revert NotLaunched();
        (amount0, amount1) = abi.decode(poolManager.unlock(abi.encode(Op.Collect, token, uint256(0), address(0))), (uint256, uint256));
        emit FeesCollected(token, amount0, amount1);
        _split(token, l.key.currency0, amount0);
        _split(token, l.key.currency1, amount1);
    }

    /// @notice Spend `quoteIn` of the coin's `burnable` quote on the coin, in its own pool, and burn what
    ///         it buys. Only the protocol recipient, who names the minimum (review V2).
    function burn(address token, uint256 quoteIn, uint256 minOut) external nonReentrant returns (uint256 tokens) {
        Launch storage l = _launches[token];
        if (l.creator == address(0)) revert NotLaunched();
        if (msg.sender != protocolRecipient) revert NotAllowed();
        if (quoteIn == 0 || quoteIn > burnable[token]) revert OverBurnable();
        burnable[token] -= quoteIn;
        tokens = abi.decode(poolManager.unlock(abi.encode(Op.Burn, token, quoteIn, address(0))), (uint256));
        if (tokens < minOut) revert TooLittle();
        emit Burnt(token, quoteIn, tokens);
    }

    function setCreatorRecipient(address token, address recipient) external {
        Launch storage l = _launches[token];
        if (l.creator == address(0)) revert NotLaunched();
        if (msg.sender != l.creatorRecipient) revert NotAllowed();
        if (recipient == address(0)) revert ZeroAddress();
        l.creatorRecipient = recipient;
        emit CreatorRecipientChanged(token, recipient);
    }

    function proposeProtocolRecipient(address recipient) external {
        if (msg.sender != protocolRecipient) revert NotAllowed();
        pendingProtocolRecipient = recipient;
        emit ProtocolRecipientProposed(recipient);
    }

    function acceptProtocolRecipient() external {
        if (msg.sender != pendingProtocolRecipient) revert NotAllowed();
        protocolRecipient = msg.sender;
        pendingProtocolRecipient = address(0);
        emit ProtocolRecipientChanged(msg.sender);
    }

    function withdraw(Currency currency) external nonReentrant {
        uint256 amount = owed[msg.sender][currency];
        if (amount == 0) revert NothingOwed();
        owed[msg.sender][currency] = 0;
        if (!_push(currency, msg.sender, amount)) revert TransferFailed();
        emit Paid(msg.sender, currency, amount, true);
    }

    function launches(address token) external view returns (Launch memory) {
        return _launches[token];
    }

    function positions(address token) external view returns (Position memory) {
        return _positions[token];
    }

    function routesOf(address token) external view returns (Routes memory) {
        return _routes[token];
    }

    // ───────────────────────────────────────────────────────────── the pool manager

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (Op op, address token, uint256 quoteIn, address buyer) = abi.decode(data, (Op, address, uint256, address));
        if (op == Op.Open) return _open(token, quoteIn, buyer);
        if (op == Op.Collect) return _collect(token);
        return abi.encode(_buy(_launches[token].key, token, quoteIn, address(this), DEAD));
    }

    function _params(address token, int256 liquidityDelta) private view returns (ModifyLiquidityParams memory) {
        Position memory p = _positions[token];
        return ModifyLiquidityParams({tickLower: p.tickLower, tickUpper: p.tickUpper, liquidityDelta: liquidityDelta, salt: bytes32(0)});
    }

    function _open(address token, uint256 quoteIn, address buyer) private returns (bytes memory) {
        PoolKey memory key = _launches[token].key;
        bool tokenIs1 = Currency.unwrap(key.currency1) == token;
        _seed(key, token, tokenIs1);
        if (quoteIn == 0) return abi.encode(uint256(0), uint256(0));
        return abi.encode(quoteIn, _buy(key, token, quoteIn, buyer, buyer));
    }

    function _seed(PoolKey memory key, address token, bool tokenIs1) private {
        Position memory p = _positions[token];
        uint160 lower = TickMath.getSqrtPriceAtTick(p.tickLower);
        uint160 upper = TickMath.getSqrtPriceAtTick(p.tickUpper);
        poolManager.initialize(key, tokenIs1 ? upper : lower);
        uint128 liquidity = tokenIs1
            ? LiquidityAmounts.getLiquidityForAmount1(lower, upper, TOTAL_SUPPLY)
            : LiquidityAmounts.getLiquidityForAmount0(lower, upper, TOTAL_SUPPLY);
        (BalanceDelta added,) = poolManager.modifyLiquidity(key, _params(token, int256(uint256(liquidity))), "");
        Currency tokenC = Currency.wrap(token);
        poolManager.sync(tokenC);
        tokenC.transfer(address(poolManager), uint256(int256(-(tokenIs1 ? added.amount1() : added.amount0()))));
        poolManager.settle();
    }

    /// @dev An exact-input buy of the coin with `quoteIn`, at the coin's fee (the hook exempts this factory
    ///      from the opening line, the tiers and the limit). The quote comes from `payer` — the launcher's
    ///      ETH already sent, the launcher's asset by `transferFrom`, or this factory's own `burnable` — and
    ///      the coin goes to `to`.
    function _buy(PoolKey memory key, address token, uint256 quoteIn, address payer, address to) private returns (uint256 got) {
        bool tokenIs1 = Currency.unwrap(key.currency1) == token;
        // casting to int256 is safe: `quoteIn` is ETH sent or an asset balance, both far below 2^255
        // forge-lint: disable-next-line(unsafe-typecast)
        int256 exactIn = -int256(quoteIn);
        BalanceDelta bought = poolManager.swap(
            key,
            SwapParams({
                zeroForOne: tokenIs1,
                amountSpecified: exactIn,
                sqrtPriceLimitX96: tokenIs1 ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );
        got = uint256(int256(tokenIs1 ? bought.amount1() : bought.amount0()));
        Currency quoteC = tokenIs1 ? key.currency0 : key.currency1;
        if (quoteC.isAddressZero()) {
            poolManager.settle{value: quoteIn}();
        } else {
            poolManager.sync(quoteC);
            if (payer == address(this)) quoteC.transfer(address(poolManager), quoteIn);
            else _pull(quoteC, payer, quoteIn);
            poolManager.settle();
        }
        poolManager.take(Currency.wrap(token), to, got);
    }

    function _collect(address token) private returns (bytes memory) {
        PoolKey memory key = _launches[token].key;
        (BalanceDelta fees,) = poolManager.modifyLiquidity(key, _params(token, 0), "");
        uint256 amount0 = uint256(int256(fees.amount0()));
        uint256 amount1 = uint256(int256(fees.amount1()));
        if (amount0 > 0) poolManager.take(key.currency0, address(this), amount0);
        if (amount1 > 0) poolManager.take(key.currency1, address(this), amount1);
        return abi.encode(amount0, amount1);
    }

    // ───────────────────────────────────────────────────────────── moving value

    function _pull(Currency currency, address from, uint256 amount) private {
        (bool ok, bytes memory answer) = Currency.unwrap(currency).call(
            abi.encodeWithSignature("transferFrom(address,address,uint256)", from, address(poolManager), amount)
        );
        if (!ok || (answer.length > 0 && !abi.decode(answer, (bool)))) revert TransferFailed();
    }

    /// @dev The protocol's share as v3 (referrer out of it), then the creator side along the coin's routes.
    function _split(address token, Currency currency, uint256 amount) private {
        if (amount == 0) return;
        uint256 creatorSide = amount * CREATOR_SHARE_BPS / 10_000;
        address referrer = referrerOf[token];
        uint256 toReferrer;
        if (referrer != address(0)) {
            toReferrer = amount * REFERRER_SHARE_BPS / 10_000;
            _send(currency, referrer, toReferrer);
        }
        _send(currency, protocolRecipient, amount - creatorSide - toReferrer);
        _route(token, currency, creatorSide);
    }

    function _route(address token, Currency currency, uint256 amount) private {
        Routes memory r = _routes[token];
        uint256 toBurn = amount * r.burnBps / 10_000;
        uint256 toRewards = amount * r.rewardsBps / 10_000;
        uint256 toWallet = amount * r.walletBps / 10_000;
        if (toBurn > 0) {
            if (Currency.unwrap(currency) == token) {
                currency.transfer(DEAD, toBurn);
                emit Burnt(token, 0, toBurn);
            } else {
                burnable[token] += toBurn;
            }
        }
        if (toRewards > 0) _send(currency, r.rewards, toRewards);
        if (toWallet > 0) _send(currency, r.wallet, toWallet);
        // the creator takes the remainder, so every route's rounding stays in the split
        _send(currency, _launches[token].creatorRecipient, amount - toBurn - toRewards - toWallet);
    }

    function _send(Currency currency, address to, uint256 amount) private {
        bool ok = _push(currency, to, amount);
        if (!ok) owed[to][currency] += amount;
        emit Paid(to, currency, amount, ok);
    }

    function _push(Currency currency, address to, uint256 amount) private returns (bool ok) {
        bytes memory answer;
        if (currency.isAddressZero()) {
            // a capped push: a recipient that burns gas cannot make `collect` run out and hold every
            // other payout (the protocol's included) hostage; what it refuses waits in `owed`
            // no return data is copied, so a recipient cannot answer with a huge blob to burn the caller's gas
            assembly ("memory-safe") {
                ok := call(PUSH_GAS, to, amount, 0, 0, 0, 0)
            }
            return ok;
        }
        (ok, answer) = Currency.unwrap(currency).call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        return ok && (answer.length == 0 || abi.decode(answer, (bool)));
    }

    receive() external payable {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
    }
}

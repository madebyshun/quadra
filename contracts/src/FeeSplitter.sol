// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

/// @notice The one call a splitter makes on a launchpad: taking out what the launchpad owes it.
interface ISplitterLaunchpad {
    function withdraw(Currency currency) external;
}

/// @title FeeSplitter
///
/// @notice A coin creator's fee share, split between up to `MAX_PAYEES` wallets by shares fixed when the
///         splitter is made. Set as a coin's creator recipient on LaunchFactoryV3
///         (`setCreatorRecipient`), it gives a v3 coin a multi-wallet split with no new hook: the pool and
///         its fees are untouched, only where the creator's 80% lands changes.
///
///         No owner, no admin, no setter: the payees and their shares never change, and nothing here can
///         hand the coin's recipient on again (the launchpad lets only the current recipient do that, and
///         this contract has no code that calls it). `distribute` is open to anyone. ETH is pushed with a
///         gas cap and no return data copied, so one payee cannot hold the others hostage; whatever a payee
///         refuses waits in `owed` for that payee's `withdraw`.
contract FeeSplitter {
    uint256 public constant MAX_PAYEES = 8;
    /// @notice Gas an ETH payout may use. A smart wallet's receive fits; a refusal goes to `owed`.
    uint256 public constant PUSH_GAS = 100_000;
    address internal constant ETH = address(0);

    address[] internal _payees;
    uint16[] internal _shares;

    /// @notice What a payee refused and may still withdraw, per currency (address(0) = ETH).
    mapping(address payee => mapping(address currency => uint256 amount)) public owed;
    /// @notice The sum of `owed` per currency: held here, never split again.
    mapping(address currency => uint256 amount) public owedTotal;

    uint256 private _locked = 1;

    event Distributed(address indexed currency, uint256 amount);
    event Paid(address indexed payee, address indexed currency, uint256 amount, bool pushed);
    event Withdrawn(address indexed payee, address indexed currency, uint256 amount);

    error BadPayees();
    error NothingOwed();
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    /// @param payees_ 1..MAX_PAYEES distinct, non-zero addresses.
    /// @param shares_ basis points per payee, each above zero, summing to 10_000.
    constructor(address[] memory payees_, uint16[] memory shares_) {
        checkPayees(payees_, shares_);
        _payees = payees_;
        _shares = shares_;
    }

    /// @notice Refuses a payee list the constructor would refuse; the app calls it before asking for a signature.
    function checkPayees(address[] memory payees_, uint16[] memory shares_) public pure {
        uint256 n = payees_.length;
        if (n == 0 || n > MAX_PAYEES || shares_.length != n) revert BadPayees();
        uint256 sum;
        for (uint256 i; i < n; i++) {
            if (payees_[i] == address(0) || shares_[i] == 0) revert BadPayees();
            for (uint256 j; j < i; j++) {
                if (payees_[j] == payees_[i]) revert BadPayees();
            }
            sum += shares_[i];
        }
        if (sum != 10_000) revert BadPayees();
    }

    function payees() external view returns (address[] memory, uint16[] memory) {
        return (_payees, _shares);
    }

    /// @notice What `distribute(currency)` would split now: the balance less what payees refused.
    function pending(address currency) public view returns (uint256) {
        return _balance(currency) - owedTotal[currency];
    }

    /// @notice Split everything this contract holds in `currency` (address(0) = ETH) by the fixed shares.
    ///         The last payee takes the rounding. Anyone may call it.
    function distribute(address currency) external nonReentrant returns (uint256 amount) {
        amount = pending(currency);
        if (amount == 0) return 0;
        uint256 n = _payees.length;
        uint256 left = amount;
        for (uint256 i; i < n; i++) {
            uint256 part = i == n - 1 ? left : amount * _shares[i] / 10_000;
            left -= part;
            _send(currency, _payees[i], part);
        }
        emit Distributed(currency, amount);
    }

    /// @notice Take out what a payee refused earlier. Sent with all the gas: the payee is pulling it.
    function withdraw(address currency) external nonReentrant {
        uint256 amount = owed[msg.sender][currency];
        if (amount == 0) revert NothingOwed();
        owed[msg.sender][currency] = 0;
        owedTotal[currency] -= amount;
        bool ok;
        if (currency == ETH) (ok,) = msg.sender.call{value: amount}("");
        else ok = _transfer(currency, msg.sender, amount);
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, currency, amount);
    }

    /// @notice Take out what a launchpad holds for this splitter (its `owed`, when a payout was refused), so it
    ///         can be distributed. Anyone may call it; it only ever moves money INTO this contract.
    function pullFrom(ISplitterLaunchpad launchpad, Currency currency) external nonReentrant {
        launchpad.withdraw(currency);
    }

    function _send(address currency, address to, uint256 amount) private {
        bool ok;
        if (currency == ETH) {
            // no return data is copied, so a payee cannot answer with a huge blob to burn the caller's gas
            assembly ("memory-safe") {
                ok := call(PUSH_GAS, to, amount, 0, 0, 0, 0)
            }
        } else {
            ok = _transfer(currency, to, amount);
        }
        if (!ok) {
            owed[to][currency] += amount;
            owedTotal[currency] += amount;
        }
        emit Paid(to, currency, amount, ok);
    }

    /// @dev ERC-20 / B20 `transfer`, accepting a token that returns nothing, refusing one that returns false.
    function _transfer(address token, address to, uint256 amount) private returns (bool ok) {
        bytes memory answer;
        (ok, answer) = token.call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        return ok && (answer.length == 0 || (answer.length == 32 && abi.decode(answer, (bool))));
    }

    function _balance(address currency) private view returns (uint256) {
        if (currency == ETH) return address(this).balance;
        (bool ok, bytes memory answer) = currency.staticcall(abi.encodeWithSignature("balanceOf(address)", address(this)));
        return ok && answer.length == 32 ? abi.decode(answer, (uint256)) : 0;
    }

    /// @dev Fees arrive from the launchpad, and from anyone who wants to add to them.
    receive() external payable {}
}

/// @title FeeSplitterFactory
/// @notice Makes FeeSplitters at addresses a creator can know before signing (CREATE2 over the caller and a
///         salt), so the app can show the splitter's address in the review and then hand the coin's fees to it.
contract FeeSplitterFactory {
    /// @notice Whether this factory made `splitter`: how an app tells a real splitter from a look-alike.
    mapping(address splitter => bool) public made;

    event Created(address indexed splitter, address indexed creator, address[] payees, uint16[] shares);

    function create(address[] calldata payees, uint16[] calldata shares, bytes32 salt) external returns (address splitter) {
        splitter = address(new FeeSplitter{salt: _salt(msg.sender, salt)}(payees, shares));
        made[splitter] = true;
        emit Created(splitter, msg.sender, payees, shares);
    }

    function predict(address creator, address[] calldata payees, uint16[] calldata shares, bytes32 salt) external view returns (address) {
        bytes32 init = keccak256(abi.encodePacked(type(FeeSplitter).creationCode, abi.encode(payees, shares)));
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), _salt(creator, salt), init)))));
    }

    function _salt(address creator, bytes32 salt) private pure returns (bytes32) {
        return keccak256(abi.encode(creator, salt));
    }
}

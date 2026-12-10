// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LaunchFactoryV4} from "../src/LaunchFactoryV4.sol";
import {HookSaltV4} from "./HookSaltV4.sol";

/// @notice Deploy launchpad v4 (the fee builder) and its hook. Run by the OWNER, with the owner's own
///         key — this repo never holds one. NOT audited.
///
///   base-forge script script/DeployLaunchFactoryV4.s.sol --rpc-url https://mainnet.base.org \
///     --account <your keystore> --broadcast --verify --verifier sourcify
///
/// ONE transaction, as v3: the factory's constructor deploys the hook with CREATE2 at a salt mined for
/// the deploying wallet's next CREATE address; the script refuses to continue if either lands elsewhere.
/// The deploying wallet becomes the quote admin: it then enables stock pairs with setQuote, exactly as
/// on v3 (scripts/quote-ticks.ts prints the lines).
contract DeployLaunchFactoryV4 is Script {
    /// Uniswap v4's PoolManager on Base (verified, as in DeployLaunchFactoryV3).
    IPoolManager internal constant POOL_MANAGER = IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    /// The protocol's fee address — `CONTRACTS.treasury` in src/config/chain.ts.
    address internal constant TREASURY = 0xD5C1dFc036F9911348EA8065F73c8123f4013FAB;
    /// Opening price for ETH pairs, as v1..v3.
    int24 internal constant START_TICK = 191_200;

    function run() external returns (LaunchFactoryV4 factory) {
        require(address(POOL_MANAGER).code.length > 0, "no PoolManager at that address on this chain");
        require(block.chainid == 8453, "this deploy is for Base mainnet (8453)");
        vm.startBroadcast();
        (, address admin,) = vm.readCallers();
        address predicted = vm.computeCreateAddress(admin, vm.getNonce(admin));
        (bytes32 salt, address hook) = HookSaltV4.find(predicted, HookSaltV4.initCodeHash(POOL_MANAGER, 1_000_000_000e18));
        factory = new LaunchFactoryV4(POOL_MANAGER, TREASURY, admin, START_TICK, salt);
        vm.stopBroadcast();
        require(address(factory) == predicted, "the factory did not land where the hook salt was mined for");
        require(address(factory.hook()) == hook, "the hook did not land at the mined address");
        require(uint160(hook) & Hooks.ALL_HOOK_MASK == HookSaltV4.FLAGS, "the hook's permission bits are wrong");
        console.log("LaunchFactoryV4", address(factory));
        console.log("LaunchHookV4", hook);
        console.log("hook salt");
        console.logBytes32(salt);
        console.log("quote admin", admin);
        console.log("referrers approved: none; the treasury calls setReferrer");
    }
}

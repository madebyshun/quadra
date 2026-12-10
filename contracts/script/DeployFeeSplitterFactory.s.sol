// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console} from "forge-std/Script.sol";
import {FeeSplitterFactory} from "../src/FeeSplitter.sol";

/// @notice Deploy the FeeSplitterFactory. Run by the OWNER, with the owner's own key; this repo never holds
///         one. No arguments, no owner, no admin: it only makes splitters and records which it made.
///
///   base-forge script script/DeployFeeSplitterFactory.s.sol --rpc-url https://mainnet.base.org   # dry run
///   base-forge script script/DeployFeeSplitterFactory.s.sol --rpc-url https://mainnet.base.org \
///     --account quadra-deployer --broadcast --verify --verifier sourcify
contract DeployFeeSplitterFactory is Script {
    function run() external returns (FeeSplitterFactory factory) {
        require(block.chainid == 8453, "this deploy is for Base mainnet (8453)");
        vm.startBroadcast();
        factory = new FeeSplitterFactory();
        vm.stopBroadcast();
        require(!factory.made(address(factory)), "a fresh factory has made nothing");
        console.log("FeeSplitterFactory", address(factory));
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Script} from "forge-std/Script.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {PQVaultFactory} from "../src/PQVaultFactory.sol";

/**
 * @notice Deploys the Keccak helper, the ML-DSA-65 verifier and the factory, in that order. The helper and the verifier
 *         hold no state and have no owner, so existing ones are reused once their code is proven identical to this build.
 * @dev    Run it through scripts/deploy.sh, which shows the cost, asks first and records the result.
 */
contract Deploy is Script {
    IEntryPoint private constant ENTRY_POINT = IEntryPoint(0x433709009B8330FDa32311DF1C2AFA402eD8D009);
    /// @dev The helper that the pinned verifier accepts (F1600_CODEHASH in ZKNOX_dilithium65.sol).
    bytes32 private constant HELPER_CODE_HASH = 0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b;
    string private constant HELPER_RUNTIME = "vendor/ETHDILITHIUM/test/f1600_170.hex";
    string private constant VERIFIER_ARTIFACT = "vendor/ETHDILITHIUM/out/ZKNOX_dilithium65.sol/ZKNOX_dilithium65.json";

    error CodeMismatch(string what, address account);
    error CreationFailed(string what);

    /// @param helper   An existing Keccak helper, or zero to deploy one.
    /// @param verifier An existing verifier, or zero to deploy one.
    function run(address helper, address verifier) external returns (address, address, PQVaultFactory factory) {
        if (helper == address(0)) {
            bytes memory runtime = vm.parseBytes(vm.trim(vm.readFile(HELPER_RUNTIME)));
            // PUSH2 size, DUP1, PUSH2 11, PUSH0, CODECOPY, PUSH0, RETURN, runtime
            helper = _broadcastCreate(
                abi.encodePacked(hex"61", uint16(runtime.length), hex"8061000b5f395ff3", runtime), "helper"
            );
        }
        if (helper.codehash != HELPER_CODE_HASH) revert CodeMismatch("helper", helper);

        bytes memory verifierInitCode = bytes.concat(vm.getCode(VERIFIER_ARTIFACT), abi.encode(helper));
        if (verifier == address(0)) {
            verifier = _broadcastCreate(verifierInitCode, "verifier");
        } else {
            // A local copy, never broadcast, to compare the immutables as well.
            address expected = _create(verifierInitCode, "verifier");
            if (verifier.codehash != expected.codehash) revert CodeMismatch("verifier", verifier);
        }

        vm.broadcast();
        factory = new PQVaultFactory(ENTRY_POINT, ISigVerifier(verifier));
        return (helper, verifier, factory);
    }

    function _broadcastCreate(bytes memory initCode, string memory what) private returns (address deployed) {
        vm.startBroadcast();
        deployed = _create(initCode, what);
        vm.stopBroadcast();
    }

    function _create(bytes memory initCode, string memory what) private returns (address deployed) {
        assembly ("memory-safe") {
            deployed := create(0, add(initCode, 32), mload(initCode))
        }
        if (deployed == address(0)) revert CreationFailed(what);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Script} from "forge-std/Script.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {Falcon512Adapter, IFalcon8} from "../src/v2/Falcon512Adapter.sol";
import {PQVaultFactoryV2} from "../src/v2/PQVaultFactoryV2.sol";
import {VerifierCodeV2} from "./VerifierCodeV2.sol";

/**
 * @notice Deploys what version 2 adds: three verifiers, what they depend on, and the factory. The Keccak helper and the
 *         ML-DSA-65 verifier of version 1 are reused.
 * @dev    Everything goes through the CREATE2 deployer that Foundry uses on every chain. So an address depends only on
 *         the code, a second run skips what exists, and nobody can put other code at these addresses. Run it through
 *         scripts/deploy-v2.sh, which shows the cost, asks first and records the result.
 */
contract DeployV2 is Script {
    IEntryPoint private constant ENTRY_POINT = IEntryPoint(0x433709009B8330FDa32311DF1C2AFA402eD8D009);
    /// @dev Of version 1's contracts, as in deployments/sepolia.json. The ML-DSA-44 verifier checks the helper's as well.
    bytes32 private constant HELPER_CODE_HASH = 0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b;
    bytes32 private constant MLDSA65_CODE_HASH = 0x57a2363b92ece18a66366a23d0ae0e4f2acce85cd2d9492ea89f2cef15517366;

    struct Deployment {
        address mldsa44Verifier;
        address slhdsaVerifier;
        address falconKeccakHelper;
        address falconCore;
        address falconAdapter;
        address factory;
    }

    error CodeMismatch(string what, address account);
    error CreationFailed(address expected);

    /// @param keccakHelper    Version 1's Keccak helper.
    /// @param mldsa65Verifier Version 1's ML-DSA-65 verifier.
    /// @param send            False only computes the addresses.
    function run(address keccakHelper, address mldsa65Verifier, bool send) external returns (Deployment memory d) {
        if (keccakHelper.codehash != HELPER_CODE_HASH) revert CodeMismatch("Keccak helper", keccakHelper);
        if (mldsa65Verifier.codehash != MLDSA65_CODE_HASH) revert CodeMismatch("ML-DSA-65 verifier", mldsa65Verifier);

        d.mldsa44Verifier = _create2(VerifierCodeV2.mldsa44(vm, keccakHelper), send);
        d.slhdsaVerifier = _create2(VerifierCodeV2.slhdsa(vm), send);
        d.falconKeccakHelper = _create2(VerifierCodeV2.falconHelper(vm), send);
        d.falconCore = _create2(VerifierCodeV2.falconCore(vm, d.falconKeccakHelper), send);
        d.falconAdapter =
            _create2(bytes.concat(type(Falcon512Adapter).creationCode, abi.encode(IFalcon8(d.falconCore))), send);
        d.factory = _create2(
            bytes.concat(
                type(PQVaultFactoryV2).creationCode,
                abi.encode(
                    ENTRY_POINT,
                    ISigVerifier(d.mldsa44Verifier),
                    ISigVerifier(mldsa65Verifier),
                    ISigVerifier(d.slhdsaVerifier),
                    ISigVerifier(d.falconAdapter)
                )
            ),
            send
        );
    }

    /// @dev One transaction for each contract that doesn't exist yet.
    function _create2(bytes memory initCode, bool send) private returns (address expected) {
        expected = vm.computeCreate2Address(bytes32(0), keccak256(initCode), CREATE2_FACTORY);
        if (!send || expected.code.length != 0) return expected;
        vm.broadcast();
        (bool ok,) = CREATE2_FACTORY.call(bytes.concat(bytes32(0), initCode));
        if (!ok || expected.code.length == 0) revert CreationFailed(expected);
    }
}

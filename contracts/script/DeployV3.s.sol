// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Script} from "forge-std/Script.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {IPQKeys, PQKeys} from "../src/v3/PQKeys.sol";
import {PQVaultFactoryV3} from "../src/v3/PQVaultFactoryV3.sol";

/**
 * @notice Deploys what version 3 adds: the contract that derives the verifiers' keys, and the factory, which makes the one
 *         copy of the vault's code. The Keccak helper and the four verifiers of versions 1 and 2 are reused.
 * @dev    Everything goes through the CREATE2 deployer that Foundry uses on every chain. So an address depends only on
 *         the code, a second run skips what exists, and nobody can put other code at these addresses. Run it through
 *         scripts/deploy-v3.sh, which shows the cost, asks first and records the result.
 */
contract DeployV3 is Script {
    IEntryPoint private constant ENTRY_POINT = IEntryPoint(0x433709009B8330FDa32311DF1C2AFA402eD8D009);

    /// @dev Of the contracts that are live already, as in deployments/sepolia.json and deployments/sepolia-v2.json.
    ///      {PQKeys} checks the helper's itself.
    bytes32 private constant MLDSA44_CODE_HASH = 0x18c26c606c39e576eaf274168f0751144b28a6f0d79d254b13e5107b88dbe5dd;
    bytes32 private constant MLDSA65_CODE_HASH = 0x57a2363b92ece18a66366a23d0ae0e4f2acce85cd2d9492ea89f2cef15517366;
    bytes32 private constant SLHDSA_CODE_HASH = 0xdd5833af7ae42b0a91c722d7f566c84f48cf295d68c70a3ee440567e72f59b15;
    bytes32 private constant FALCON_CODE_HASH = 0x52d602583e3440104e1a6b1958c1a6f4af3a2d302ba42b118ab63aa6ed0f7298;

    struct Deployment {
        address pqKeys;
        address factory;
    }

    error CodeMismatch(string what, address account);
    error CreationFailed(address expected);

    /// @param keccakHelper Version 1's Keccak helper.
    /// @param verifiers    The live verifiers, in the order of the algorithms.
    /// @param send         False only computes the addresses.
    function run(address keccakHelper, address[4] calldata verifiers, bool send)
        external
        returns (Deployment memory d)
    {
        bytes32[4] memory hashes = [MLDSA44_CODE_HASH, MLDSA65_CODE_HASH, SLHDSA_CODE_HASH, FALCON_CODE_HASH];
        string[4] memory names = ["ML-DSA-44 verifier", "ML-DSA-65 verifier", "SLH-DSA verifier", "Falcon adapter"];
        for (uint256 i; i < verifiers.length; ++i) {
            if (verifiers[i].codehash != hashes[i]) revert CodeMismatch(names[i], verifiers[i]);
        }

        d.pqKeys = _create2(bytes.concat(type(PQKeys).creationCode, abi.encode(keccakHelper)), send);
        d.factory = _create2(
            bytes.concat(
                type(PQVaultFactoryV3).creationCode,
                abi.encode(
                    ENTRY_POINT,
                    IPQKeys(d.pqKeys),
                    ISigVerifier(verifiers[0]),
                    ISigVerifier(verifiers[1]),
                    ISigVerifier(verifiers[2]),
                    ISigVerifier(verifiers[3])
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

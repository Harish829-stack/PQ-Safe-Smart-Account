// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Vm} from "forge-std/Vm.sol";

/// @notice The creation code of the verifiers that version 2 adds, each from its authors' own build. The deploy script and
///         the tests share it, so the tests run the code that gets deployed.
library VerifierCodeV2 {
    string private constant MLDSA44 = "vendor/ETHDILITHIUM/out/ZKNOX_dilithium44.sol/ZKNOX_dilithium44.json";
    string private constant SLHDSA =
        "vendor/slh-dsa-sha2-128s-evm/out/SlhDsaSha2_128sVerifier.yul/SlhDsaSha2_128sVerifier.json";
    string private constant FALCON = "vendor/solidity-pqc/out/ZKNOX_falcon8.sol/ZKNOX_falcon8.json";

    function mldsa44(Vm vm, address keccakHelper) internal view returns (bytes memory) {
        return bytes.concat(_code(vm, MLDSA44), abi.encode(keccakHelper));
    }

    function slhdsa(Vm vm) internal view returns (bytes memory) {
        return _code(vm, SLHDSA);
    }

    function falconCore(Vm vm, address keccakHelper) internal view returns (bytes memory) {
        return bytes.concat(_code(vm, FALCON), abi.encode(keccakHelper));
    }

    /// @dev Falcon uses another Keccak helper than ML-DSA.
    function falconHelper(Vm vm) internal view returns (bytes memory) {
        return helper(vm, "vendor/solidity-pqc/helpers/f1600_zknox.hex");
    }

    /// @dev PUSH2 size, DUP1, PUSH2 11, PUSH0, CODECOPY, PUSH0, RETURN, runtime
    function helper(Vm vm, string memory path) internal view returns (bytes memory) {
        bytes memory runtime = vm.parseBytes(vm.trim(vm.readFile(path)));
        return abi.encodePacked(hex"61", uint16(runtime.length), hex"8061000b5f395ff3", runtime);
    }

    /// @dev Not vm.getCode, which refuses the Yul verifier because it has no ABI.
    function _code(Vm vm, string memory artifact) private view returns (bytes memory) {
        return vm.parseJsonBytes(vm.readFile(artifact), ".bytecode.object");
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount} from "account-abstraction/contracts/core/BaseAccount.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {Vm} from "forge-std/Vm.sol";
import {PQVault} from "../src/PQVault.sol";
import {PQVaultFactory} from "../src/PQVaultFactory.sol";
import {PQVaultTest} from "./utils/PQVaultTest.sol";

/// @notice The other half of `packages/signing/test/vectors.test.ts`: the contracts must agree with the signing library
///         on every value in `test-vectors/operations.json`. It uses Sepolia's chain id and addresses, because the hashes
///         depend on them.
contract PQVaultVectorsTest is PQVaultTest {
    using stdJson for string;

    function setUp() public override {
        string memory json = _file();
        vm.chainId(json.readUint(".chainId"));
        entryPoint = IEntryPoint(json.readAddress(".entryPoint"));
        verifier = ISigVerifier(json.readAddress(".verifier"));
        factory = PQVaultFactory(json.readAddress(".factory"));

        address helper = json.readAddress(".keccakHelper");
        vm.etch(helper, vm.parseBytes(vm.trim(vm.readFile("vendor/ETHDILITHIUM/test/f1600_170.hex"))));
        deployCodeTo("EntryPoint.sol:EntryPoint", address(entryPoint));
        deployCodeTo(VERIFIER_ARTIFACT, abi.encode(helper), address(verifier));
        deployCodeTo("PQVaultFactory.sol:PQVaultFactory", abi.encode(entryPoint, verifier), address(factory));
        address created =
            factory.createVault(json.readAddress(".owner"), json.readBytes32(".key.id"), json.readBytes(".key.raw"));
        vault = PQVault(payable(created));
    }

    function test_keyAndVaultAddressMatch() public view {
        string memory json = _file();
        assertEq(json.readBytes32(".key.id"), keccak256(json.readBytes(".key.expanded")));
        assertEq(address(vault), json.readAddress(".vault"));
    }

    function test_validVectors_haveTheSameHashAndAreAccepted() public {
        string memory json = _file();
        uint256 count;
        for (; vm.keyExistsJson(json, _at("valid", count, "")); ++count) {
            this.checkValid(count);
        }
        assertEq(count, 7, "number of valid vectors");
    }

    function test_invalidVectors_areRefused() public {
        string memory json = _file();
        uint256 count;
        for (; vm.keyExistsJson(json, _at("invalid", count, "")); ++count) {
            this.checkInvalid(count);
        }
        assertEq(count, 13, "number of invalid vectors");
    }

    /// @dev External, so that each vector gets fresh memory: every read copies the whole file.
    function checkValid(uint256 i) external {
        string memory json = _file();
        string memory name = json.readString(_at("valid", i, ".name"));
        PackedUserOperation memory op = _readOperation(json, i);
        bytes32 hash = entryPoint.getUserOpHash(op);
        assertEq(hash, json.readBytes32(_at("valid", i, ".hash")), name);
        assertEq(op.callData, _callData(json, i), name);

        op.signature = _readSignature(json, "valid", i);
        assertEq(keccak256(op.signature), json.readBytes32(_at("valid", i, ".signatureHash")), name);
        vm.recordLogs();
        assertEq(_validate(op, hash), 0, name);
        assertEq(_countVaultEvents(vm.getRecordedLogs()), 1, name);
    }

    function checkInvalid(uint256 i) external {
        string memory json = _file();
        string memory name = json.readString(_at("invalid", i, ".name"));
        PackedUserOperation memory op = _readOperation(json, 1);
        op.signature = _readSignature(json, "invalid", i);
        vm.recordLogs();
        assertEq(_validate(op, entryPoint.getUserOpHash(op)), 1, name);
        assertEq(vm.getRecordedLogs().length, 0, name);
    }

    // --- Reading the file ---

    /// @dev Not kept in storage, because that costs more gas than a test has.
    function _file() private view returns (string memory) {
        return vm.readFile("test-vectors/operations.json");
    }

    function _at(string memory list, uint256 i, string memory field) private pure returns (string memory) {
        return string.concat(".", list, "[", vm.toString(i), "]", field);
    }

    function _uint(string memory json, uint256 i, string memory field) private pure returns (uint256) {
        return json.readUint(_at("valid", i, string.concat(".operation.", field)));
    }

    function _readOperation(string memory json, uint256 i) private pure returns (PackedUserOperation memory op) {
        op.sender = json.readAddress(_at("valid", i, ".operation.sender"));
        op.nonce = _uint(json, i, "nonce");
        op.callData = json.readBytes(_at("valid", i, ".operation.callData"));
        op.accountGasLimits =
            _pack(uint128(_uint(json, i, "verificationGasLimit")), uint128(_uint(json, i, "callGasLimit")));
        op.preVerificationGas = _uint(json, i, "preVerificationGas");
        op.gasFees = _pack(uint128(_uint(json, i, "maxPriorityFeePerGas")), uint128(_uint(json, i, "maxFeePerGas")));
    }

    function _readSignature(string memory json, string memory list, uint256 i) private view returns (bytes memory) {
        string memory ownKey = _at(list, i, ".expandedKey");
        return abi.encode(
            json.readBytes(_at(list, i, ".ecdsa")),
            json.readBytes(_at(list, i, ".mldsa")),
            vm.keyExistsJson(json, ownKey) ? json.readBytes(ownKey) : json.readBytes(".key.expanded")
        );
    }

    /// @dev The call data that Solidity itself makes from the listed calls.
    function _callData(string memory json, uint256 i) private view returns (bytes memory) {
        uint256 count;
        while (vm.keyExistsJson(json, _call(i, count, ""))) ++count;
        BaseAccount.Call[] memory calls = new BaseAccount.Call[](count);
        for (uint256 j; j < count; ++j) {
            calls[j] = BaseAccount.Call(
                json.readAddress(_call(i, j, ".to")),
                json.readUint(_call(i, j, ".value")),
                json.readBytes(_call(i, j, ".data"))
            );
        }
        if (count > 1) return abi.encodeCall(BaseAccount.executeBatch, (calls));
        return abi.encodeCall(BaseAccount.execute, (calls[0].target, calls[0].value, calls[0].data));
    }

    function _call(uint256 i, uint256 j, string memory field) private pure returns (string memory) {
        return _at("valid", i, string.concat(".calls[", vm.toString(j), "]", field));
    }

    function _validate(PackedUserOperation memory op, bytes32 hash) private returns (uint256) {
        vm.prank(address(entryPoint));
        return vault.validateUserOp(op, hash, 0);
    }
}

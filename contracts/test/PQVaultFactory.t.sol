// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {PQVault} from "../src/PQVault.sol";
import {PQVaultFactory} from "../src/PQVaultFactory.sol";
import {PQVaultTest} from "./utils/PQVaultTest.sol";

contract PQVaultFactoryTest is PQVaultTest {
    address private alice = makeAddr("alice");

    function test_createVault_deploysAtThePredictedAddressAndEmits() public {
        address predicted = factory.predictVault(alice, pqKey.id, pqKey.raw);
        assertEq(predicted.code.length, 0);
        vm.expectEmit(true, true, true, true, address(factory));
        emit PQVaultFactory.VaultCreated(predicted, alice, pqKey.id, pqKey.raw);
        PQVault created = PQVault(payable(factory.createVault(alice, pqKey.id, pqKey.raw)));

        assertEq(address(created), predicted);
        assertEq(created.ecdsaOwner(), alice);
        assertEq(created.pqKeyId(), pqKey.id);
        assertEq(address(created.pqVerifier()), address(verifier));
        assertEq(address(created.entryPoint()), address(entryPoint));
    }

    /// Someone may create the vault first. The owner's own call then returns the same vault and emits nothing.
    function test_createVault_isIdempotentForAnyCaller() public {
        vm.prank(makeAddr("front-runner"));
        address first = factory.createVault(alice, pqKey.id, pqKey.raw);
        vm.deal(first, 1 ether);
        vm.recordLogs();
        vm.prank(alice);
        assertEq(factory.createVault(alice, pqKey.id, pqKey.raw), first);
        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(first.balance, 1 ether);
    }

    function test_address_isBoundToEveryInput() public view {
        address base = factory.predictVault(alice, pqKey.id, pqKey.raw);
        bytes memory otherRaw = bytes.concat(pqKey.raw);
        otherRaw[0] ^= 0x01;
        assertNotEq(factory.predictVault(bundler, pqKey.id, pqKey.raw), base, "owner");
        assertNotEq(factory.predictVault(alice, keccak256("other"), pqKey.raw), base, "pqKeyId");
        assertNotEq(factory.predictVault(alice, pqKey.id, otherRaw), base, "raw key");

        // The factory's own address also enters CREATE2, so compare the init code hashes behind the addresses.
        bytes32 salt = keccak256(pqKey.raw);
        bytes32 initHash = _initCodeHash(entryPoint, alice, pqKey.id, verifier);
        assertEq(vm.computeCreate2Address(salt, initHash, address(factory)), base, "independent CREATE2 computation");
        assertNotEq(_initCodeHash(IEntryPoint(bundler), alice, pqKey.id, verifier), initHash, "EntryPoint");
        assertNotEq(_initCodeHash(entryPoint, alice, pqKey.id, ISigVerifier(bundler)), initHash, "verifier");
    }

    function test_rejectsZeroOwnerZeroKeyIdAndWrongKeyLength() public {
        _assertBothRevert(address(0), pqKey.id, pqKey.raw, abi.encodeWithSelector(PQVault.ZeroOwner.selector));
        _assertBothRevert(alice, bytes32(0), pqKey.raw, abi.encodeWithSelector(PQVault.ZeroPqKeyId.selector));
        uint256[4] memory lengths = [uint256(0), 1951, 1953, 38_112];
        for (uint256 i; i < lengths.length; ++i) {
            _assertBothRevert(
                alice,
                pqKey.id,
                new bytes(lengths[i]),
                abi.encodeWithSelector(PQVaultFactory.InvalidPublicKeyLength.selector, lengths[i])
            );
        }
    }

    function test_constructor_rejectsAddressesWithoutCode() public {
        vm.expectRevert(abi.encodeWithSelector(PQVaultFactory.NotAContract.selector, alice));
        new PQVaultFactory(IEntryPoint(alice), verifier);
        vm.expectRevert(abi.encodeWithSelector(PQVaultFactory.NotAContract.selector, alice));
        new PQVaultFactory(entryPoint, ISigVerifier(alice));
    }

    function testFuzz_predictionMatchesCreation(address ecdsaOwner, bytes32 pqKeyId, bytes32 keySeed) public {
        vm.assume(ecdsaOwner != address(0) && pqKeyId != bytes32(0));
        bytes memory raw = new bytes(1952);
        for (uint256 i; i < 61; ++i) {
            bytes32 word = keccak256(abi.encode(keySeed, i));
            assembly ("memory-safe") {
                mstore(add(add(raw, 32), mul(i, 32)), word)
            }
        }
        address predicted = factory.predictVault(ecdsaOwner, pqKeyId, raw);
        assertEq(factory.createVault(ecdsaOwner, pqKeyId, raw), predicted);
        assertEq(PQVault(payable(predicted)).ecdsaOwner(), ecdsaOwner);
        assertEq(PQVault(payable(predicted)).pqKeyId(), pqKeyId);
    }

    function _assertBothRevert(address ecdsaOwner, bytes32 pqKeyId, bytes memory raw, bytes memory err) private {
        vm.expectRevert(err);
        factory.createVault(ecdsaOwner, pqKeyId, raw);
        vm.expectRevert(err);
        factory.predictVault(ecdsaOwner, pqKeyId, raw);
    }

    function _initCodeHash(IEntryPoint ep, address ecdsaOwner, bytes32 pqKeyId, ISigVerifier v)
        private
        pure
        returns (bytes32)
    {
        return keccak256(bytes.concat(type(PQVault).creationCode, abi.encode(ep, ecdsaOwner, pqKeyId, v)));
    }
}

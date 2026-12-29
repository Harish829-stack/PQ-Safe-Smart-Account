// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {Algorithm, Algorithms} from "../../src/v2/Algorithms.sol";
import {IPQKeys, PQKeys} from "../../src/v3/PQKeys.sol";
import {PQVaultFactoryV3} from "../../src/v3/PQVaultFactoryV3.sol";
import {PQVaultV3} from "../../src/v3/PQVaultV3.sol";
import {PQVaultV3TestBase} from "../utils/PQVaultV3TestBase.sol";

/// @dev The keys that a vault derives, its creation and its proxy.
contract PQVaultV3KeysTest is PQVaultV3TestBase {
    using Algorithms for Algorithm;

    // --- Audit M-01: the vault derives the key itself ---

    /// The key that the vault uses is the one in the event, in the form that ZKNox's own tools give for it.
    function test_keys_areDerivedFromThePublicKey() public {
        for (uint8 i; i < 4; ++i) {
            for (uint256 n; n < 5; ++n) {
                Key memory key = _key(Algorithm(i), vm.toString(n));
                assertEq(pqKeys.verifierKey(key.algorithm, key.raw), key.expanded);
                assertEq(key.expanded.length, key.algorithm.keyBytes());
            }
            Key memory first = _key(Algorithm(i), "first");
            address predicted = factoryV3.predictVault(owner, first.algorithm, first.raw);
            vm.expectEmit(address(factoryV3));
            emit PQVaultFactoryV3.VaultCreated(predicted, owner, first.id, first.algorithm, first.raw);
            assertEq(PQVaultV3(payable(factoryV3.createVault(owner, first.algorithm, first.raw))).pqKeyId(), first.id);
        }
    }

    /// The attack on version 2. A key for which anybody can sign has no place in the interface any more, and the vault
    /// refuses it in an operation.
    function test_keys_aForgeableKeyNeverWorks() public {
        Key memory honest = _key(Algorithm.MLDSA65, "honest");
        PQVaultV3 v = _vault(honest);
        bytes memory forgeable = _ffi("dishonest-key", "", "");
        assertNotEq(v.pqKeyId(), keccak256(forgeable));

        PackedUserOperation memory op = _payment(v);
        bytes32 hash = _hash(v, op);
        bytes memory forged = _ffi("forge", vm.toString(hash), ""); // by nobody, and the verifier accepts it
        assertEq(verifier.verify(forgeable, hash, forged), ISigVerifier.verify.selector);
        _refused(v, op, _signEcdsa(OWNER_KEY, hash), forged, forgeable);

        // As a "public key" it has the wrong length, whatever the algorithm.
        for (uint8 i; i < 4; ++i) {
            vm.expectRevert(abi.encodeWithSelector(PQKeys.InvalidPublicKeyLength.selector, forgeable.length));
            factoryV3.createVault(owner, Algorithm(i), forgeable);
            vm.prank(address(entryPoint));
            vm.expectRevert(abi.encodeWithSelector(PQKeys.InvalidPublicKeyLength.selector, forgeable.length));
            v.changeAlgorithm(Algorithm(i), forgeable, forged);
        }
    }

    function test_pqKeys_refusesInvalidInput() public {
        vm.expectRevert(PQKeys.BadHelper.selector);
        new PQKeys(address(verifier));
        for (uint8 i; i < 4; ++i) {
            uint256 length = Algorithm(i).rawKeyBytes();
            vm.expectRevert(abi.encodeWithSelector(PQKeys.InvalidPublicKeyLength.selector, length + 1));
            pqKeys.verifierKey(Algorithm(i), new bytes(length + 1));
            vm.expectRevert(abi.encodeWithSelector(PQKeys.InvalidPublicKeyLength.selector, length - 1));
            pqKeys.verifierKey(Algorithm(i), new bytes(length - 1));
        }
        // Falcon: another first byte, and a first coefficient of q = 12289 and then of q - 1.
        Key memory key = _key(Algorithm.FALCON512, "first");
        bytes memory bad = bytes.concat(key.raw);
        bad[0] = 0x0a;
        _refusesFalconKey(bad);
        bad = bytes.concat(key.raw);
        (bad[1], bad[2]) = (bytes1(uint8(12289 >> 6)), bytes1(uint8((12289 & 63) << 2) | uint8(key.raw[2]) & 3));
        _refusesFalconKey(bad);
        bad[2] = bytes1(uint8((12288 & 63) << 2) | uint8(key.raw[2]) & 3);
        assertEq(pqKeys.verifierKey(Algorithm.FALCON512, bad).length, 1024);
    }

    function _refusesFalconKey(bytes memory bad) private {
        vm.expectRevert(PQKeys.InvalidPublicKey.selector);
        pqKeys.verifierKey(Algorithm.FALCON512, bad);
        vm.expectRevert(PQKeys.InvalidPublicKey.selector);
        factoryV3.predictVault(owner, Algorithm.FALCON512, bad);
        vm.expectRevert(PQKeys.InvalidPublicKey.selector);
        factoryV3.createVault(owner, Algorithm.FALCON512, bad);
    }

    // --- Factory and proxies ---

    function test_factory_predictsAndIsIdempotent() public {
        for (uint8 i; i < 4; ++i) {
            Key memory key = _key(Algorithm(i), "factory");
            address predicted = factoryV3.predictVault(owner, key.algorithm, key.raw);
            assertFalse(factoryV3.isVault(predicted));
            uint256 gas = gasleft();
            assertEq(factoryV3.createVault(owner, key.algorithm, key.raw), predicted);
            assertLt(gas - gasleft(), TRANSACTION_GAS * 2 / 3, "a wallet adds up to half of the estimate");
            assertTrue(factoryV3.isVault(predicted));
            vm.prank(makeAddr("front-runner"));
            assertEq(factoryV3.createVault(owner, key.algorithm, key.raw), predicted);
            assertNotEq(factoryV3.predictVault(bundler, key.algorithm, key.raw), predicted);
        }
        assertFalse(factoryV3.isVault(address(factoryV3.implementation())));
        assertFalse(factoryV3.isVault(address(0)));
    }

    function test_factory_refusesBadArguments() public {
        Key memory key = _key(Algorithm.SLHDSA128S, "first");
        vm.expectRevert(PQVaultV3.ZeroOwner.selector);
        factoryV3.createVault(address(0), key.algorithm, key.raw);
        vm.expectRevert(PQVaultV3.ZeroOwner.selector);
        factoryV3.predictVault(address(0), key.algorithm, key.raw);
        vm.expectRevert(abi.encodeWithSelector(PQKeys.InvalidPublicKeyLength.selector, 32));
        factoryV3.createVault(owner, Algorithm.MLDSA65, key.raw);
        vm.expectRevert(abi.encodeWithSelector(PQVaultFactoryV3.InvalidPublicKeyLength.selector, 32));
        factoryV3.predictVault(owner, Algorithm.MLDSA65, key.raw);
        address empty = makeAddr("no code");
        vm.expectRevert(abi.encodeWithSelector(PQVaultFactoryV3.NotAContract.selector, empty));
        new PQVaultFactoryV3(entryPoint, IPQKeys(empty), verifier, verifier, verifier, verifier);
        vm.expectRevert(abi.encodeWithSelector(PQVaultFactoryV3.NotAContract.selector, empty));
        new PQVaultFactoryV3(entryPoint, IPQKeys(address(pqKeys)), verifier, verifier, verifier, ISigVerifier(empty));
    }

    /// Nobody can give a vault other keys, or use the copy behind the proxies as a vault.
    function test_initialize_onlyOnceAndOnlyByTheFactory() public {
        Key memory key = _key(Algorithm.SLHDSA128S, "first");
        PQVaultV3 v = _vault(key);
        PQVaultV3 implementation = factoryV3.implementation();
        PQVaultV3[2] memory targets = [v, implementation];
        for (uint256 i; i < 2; ++i) {
            vm.expectRevert(PQVaultV3.NotFromFactory.selector);
            targets[i].initialize(bundler, key.algorithm, key.raw);
            vm.prank(address(entryPoint));
            vm.expectRevert(PQVaultV3.NotFromFactory.selector);
            targets[i].initialize(bundler, key.algorithm, key.raw);
        }
        vm.prank(address(factoryV3));
        vm.expectRevert(PQVaultV3.AlreadyInitialized.selector);
        v.initialize(bundler, key.algorithm, key.raw);

        assertEq(implementation.ecdsaOwner(), address(0));
        assertEq(implementation.pqKeyId(), 0);
        vm.deal(address(implementation), 10 ether);
        PackedUserOperation memory op = _payment(implementation);
        bytes32 hash = _hash(implementation, op);
        op.signature = abi.encode(new bytes(65), new bytes(2420), new bytes(21_216));
        vm.prank(address(entryPoint));
        assertEq(implementation.validateUserOp(op, hash, 0), 1);

        // The vault's code is the standard proxy and names the implementation, so it can't be replaced.
        assertEq(
            address(v).code,
            abi.encodePacked(hex"363d3d373d3d3d363d73", address(implementation), hex"5af43d82803e903d91602b57fd5bf3")
        );
    }

    /// ERC-7562: during validation, a vault reads no storage but its own.
    function test_validation_readsOnlyTheVaultsStorage() public {
        for (uint8 i; i < 4; ++i) {
            Key memory key = _key(Algorithm(i), "first");
            PQVaultV3 v = _vault(key);
            PackedUserOperation memory op = _payment(v);
            bytes32 hash = entryPoint.getUserOpHash(op);
            _signWith(op, key);
            address[4] memory others =
                [address(v.pqVerifier()), address(factoryV3), address(factoryV3.implementation()), address(pqKeys)];
            vm.record();
            vm.prank(address(entryPoint));
            assertEq(v.validateUserOp(op, hash, 0), 0);
            for (uint256 j; j < others.length; ++j) {
                (bytes32[] memory reads, bytes32[] memory writes) = vm.accesses(others[j]);
                assertEq(reads.length + writes.length, 0);
            }
            (, bytes32[] memory own) = vm.accesses(address(v));
            assertEq(own.length, 0);
        }
    }
}

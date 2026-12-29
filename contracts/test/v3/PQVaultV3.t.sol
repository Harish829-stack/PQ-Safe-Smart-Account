// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount} from "account-abstraction/contracts/core/BaseAccount.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {Algorithm} from "../../src/v2/Algorithms.sol";
import {PQVaultV3} from "../../src/v3/PQVaultV3.sol";
import {PQVaultV3TestBase} from "../utils/PQVaultV3TestBase.sol";

/// @dev Signatures, and both kinds of change. Nothing here is mocked.
contract PQVaultV3Test is PQVaultV3TestBase {
    // --- Every algorithm: both signatures are required ---

    function test_everyAlgorithm_paysOnlyWithBothSignatures() public {
        for (uint8 i; i < 4; ++i) {
            Key memory key = _key(Algorithm(i), "first");
            PQVaultV3 v = _vault(key);
            PackedUserOperation memory op = _payment(v);
            bytes32 userOpHash = entryPoint.getUserOpHash(op);
            bytes32 hash = v.operationHash(op, userOpHash);
            bytes memory ecdsa = _signEcdsa(OWNER_KEY, hash);
            bytes memory pq = _signPq(key, hash);

            // The stolen ECDSA key alone, with every kind of bad post-quantum half.
            _refused(v, op, ecdsa, "", key.expanded);
            _refused(v, op, ecdsa, new bytes(pq.length), key.expanded);
            _refused(v, op, ecdsa, _flip(pq, pq.length / 2), key.expanded);
            _refused(v, op, ecdsa, _signPq(key, keccak256("another message")), key.expanded);
            _refused(v, op, ecdsa, bytes.concat(pq, hex"00"), key.expanded);
            // An attacker's own post-quantum key, with a signature that matches it.
            Key memory attacker = _key(Algorithm(i), "attacker");
            _refused(v, op, ecdsa, _signPq(attacker, hash), attacker.expanded);
            _refused(v, op, ecdsa, pq, _flip(key.expanded, 20));
            // The post-quantum key alone.
            _refused(v, op, new bytes(65), pq, key.expanded);
            _refused(v, op, _signEcdsa(uint256(keccak256("stranger")), hash), pq, key.expanded);
            // Signatures over the bare userOpHash, which is what the versions before took.
            _refused(v, op, _signEcdsa(OWNER_KEY, userOpHash), pq, key.expanded);
            _refused(v, op, ecdsa, _signPq(key, userOpHash), key.expanded);

            uint256 before = recipient.balance;
            op.signature = abi.encode(ecdsa, pq, key.expanded);
            vm.expectEmit(true, true, true, true, address(v));
            emit PQVaultV3.HybridSignatureVerified(
                userOpHash, key.id, owner, address(v.pqVerifier()), keccak256(ecdsa), keccak256(pq)
            );
            _handle(op);
            assertEq(recipient.balance, before + 1 ether);

            // And not twice.
            vm.prank(bundler, bundler);
            vm.expectRevert();
            entryPoint.handleOps(_ops(op), beneficiary);
        }
    }

    /// The signatures cover every field: a change of any one makes them worthless.
    function test_signatures_coverEveryField() public {
        Key memory key = _key(Algorithm.SLHDSA128S, "first");
        PQVaultV3 v = _vault(key);
        PackedUserOperation memory signed = _payment(v);
        _signWith(signed, key);
        for (uint256 i; i < 7; ++i) {
            PackedUserOperation memory op = _payment(v);
            op.signature = signed.signature;
            if (i == 0) op.callData = abi.encodeCall(BaseAccount.execute, (recipient, 1 ether + 1, ""));
            if (i == 1) op.callData = abi.encodeCall(BaseAccount.execute, (bundler, 1 ether, ""));
            if (i == 2) op.callData = abi.encodeCall(BaseAccount.execute, (recipient, 1 ether, hex"00"));
            if (i == 3) op.nonce = 1 << 64;
            if (i == 4) op.accountGasLimits = _pack(3_000_001, 500_000);
            if (i == 5) op.preVerificationGas += 1;
            if (i == 6) op.gasFees = _pack(1 gwei, 1 gwei + 1);
            vm.prank(bundler, bundler);
            vm.expectRevert(abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA24 signature error"));
            entryPoint.handleOps(_ops(op), beneficiary);
        }
        _handle(signed);
    }

    // --- Changing the post-quantum key ---

    /// From each algorithm to each other one, and to a new key of the same one, within one transaction's gas.
    function test_changeAlgorithm_worksBetweenAllAlgorithms() public {
        for (uint8 from; from < 4; ++from) {
            for (uint8 to; to < 4; ++to) {
                Key memory oldKey = _key(Algorithm(from), "first");
                Key memory next = _key(Algorithm(to), "second");
                PQVaultV3 v = _vault(oldKey);
                uint256 snapshot = vm.snapshotState();

                PackedUserOperation memory op = _change(v, next, _signPq(next, v.newKeyHash(next.algorithm, next.raw)));
                _signWith(op, oldKey);
                vm.expectEmit(true, true, true, true, address(v));
                emit PQVaultV3.AlgorithmChanged(oldKey.algorithm, next.algorithm, next.id, 1, next.raw);
                uint256 gas = gasleft();
                _handle(op);
                assertLt(gas - gasleft(), TRANSACTION_GAS - 3_000_000, "leaves too little for the calldata");

                assertEq(uint8(v.algorithm()), to);
                assertEq(v.pqKeyId(), next.id);
                assertEq(address(v.pqVerifier()), address(factoryV3.verifierOf(Algorithm(to))));
                assertEq(v.keyVersion(), 1);
                assertEq(v.ecdsaOwner(), owner);

                // The old key is worthless now, and the new one works. Address and funds stay.
                op = _payment(v);
                bytes32 hash = _hash(v, op);
                _refused(v, op, _signEcdsa(OWNER_KEY, hash), _signPq(oldKey, hash), oldKey.expanded);
                uint256 before = recipient.balance;
                _signWith(op, next);
                _handle(op);
                assertEq(recipient.balance, before + 1 ether);
                vm.revertToState(snapshot);
            }
        }
    }

    /// The point of the vault: with a stolen ECDSA key, nobody can replace either key.
    function test_changes_needBothCurrentKeys() public {
        Key memory current = _key(Algorithm.MLDSA65, "first");
        Key memory attacker = _key(Algorithm.SLHDSA128S, "attacker");
        uint256 stranger = uint256(keccak256("stranger"));
        PQVaultV3 v = _vault(current);
        PackedUserOperation[2] memory ops = [
            _change(v, attacker, _signPq(attacker, v.newKeyHash(attacker.algorithm, attacker.raw))),
            _changeOwner(v, vm.addr(stranger), _signEcdsa(stranger, v.newOwnerHash(vm.addr(stranger))))
        ];
        for (uint256 i; i < 2; ++i) {
            bytes32 hash = _hash(v, ops[i]);
            _refused(v, ops[i], _signEcdsa(OWNER_KEY, hash), _signPq(attacker, hash), attacker.expanded);
            _refused(v, ops[i], _signEcdsa(stranger, hash), _signPq(current, hash), current.expanded);
        }
        assertEq(v.pqKeyId(), current.id);
        assertEq(v.ecdsaOwner(), owner);
    }

    function test_changes_refuseEveryCallerExceptTheEntryPoint() public {
        Key memory next = _key(Algorithm.FALCON512, "second");
        PQVaultV3 v = _vault(_key(Algorithm.SLHDSA128S, "first"));
        bytes memory keySignature = _signPq(next, v.newKeyHash(next.algorithm, next.raw));
        bytes memory ownerSignature = _signEcdsa(newOwnerKey, v.newOwnerHash(newOwner));
        address[5] memory callers = [owner, newOwner, address(factoryV3), address(v), bundler];
        for (uint256 i; i < callers.length; ++i) {
            vm.prank(callers[i]);
            vm.expectPartialRevert(BaseAccount.NotFromEntryPoint.selector);
            v.changeAlgorithm(next.algorithm, next.raw, keySignature);
            vm.prank(callers[i]);
            vm.expectPartialRevert(BaseAccount.NotFromEntryPoint.selector);
            v.changeOwner(newOwner, ownerSignature);
        }
    }

    /// A mistake must not lock the vault: the new key has to prove that somebody holds it.
    function test_changeAlgorithm_refusesANewKeyThatDidNotSign() public {
        PQVaultV3 v = _vault(_key(Algorithm.SLHDSA128S, "first"));
        PQVaultV3 other = _vault(_key(Algorithm.SLHDSA128S, "other"));
        for (uint8 i; i < 4; ++i) {
            Key memory next = _key(Algorithm(i), "second");
            bytes memory good = _signPq(next, v.newKeyHash(next.algorithm, next.raw));
            bytes[5] memory bad = [
                _flip(good, good.length / 2),
                bytes(""),
                bytes.concat(good, hex"00"),
                _signPq(next, keccak256("x")),
                _signPq(next, other.newKeyHash(next.algorithm, next.raw))
            ];
            for (uint256 j; j < bad.length; ++j) {
                vm.prank(address(entryPoint));
                vm.expectRevert(PQVaultV3.NewKeySignatureInvalid.selector);
                v.changeAlgorithm(next.algorithm, next.raw, bad[j]);
            }
        }
        Key memory same = _key(Algorithm.SLHDSA128S, "first");
        bytes memory signature = _signPq(same, v.newKeyHash(same.algorithm, same.raw));
        vm.prank(address(entryPoint));
        vm.expectRevert(PQVaultV3.SameKey.selector);
        v.changeAlgorithm(same.algorithm, same.raw, signature);
    }

    /// A failed change costs its fee, and leaves the vault as it was.
    function test_changes_thatFailLeaveTheVaultUsable() public {
        Key memory a = _key(Algorithm.FALCON512, "first");
        Key memory b = _key(Algorithm.SLHDSA128S, "second");
        PQVaultV3 v = _vault(a);
        PackedUserOperation memory op = _change(v, b, new bytes(7856));
        _signWith(op, a);
        _handle(op);
        op = _changeOwner(v, newOwner, new bytes(65));
        _signWith(op, a);
        _handle(op);
        assertEq(v.pqKeyId(), a.id);
        assertEq(v.ecdsaOwner(), owner);
        assertEq(v.keyVersion(), 0);
        op = _payment(v);
        _signWith(op, a);
        _handle(op);
        assertEq(recipient.balance, 1 ether);
    }

    // --- Audit M-02: changing the ECDSA owner ---

    function test_changeOwner_replacesTheOwner() public {
        Key memory key = _key(Algorithm.MLDSA44, "first");
        PQVaultV3 v = _vault(key);
        PackedUserOperation memory op = _changeOwner(v, newOwner, _signEcdsa(newOwnerKey, v.newOwnerHash(newOwner)));
        _signWith(op, key);
        vm.expectEmit(true, true, true, true, address(v));
        emit PQVaultV3.OwnerChanged(owner, newOwner, 1);
        _handle(op);
        assertEq(v.ecdsaOwner(), newOwner);
        assertEq(v.keyVersion(), 1);
        assertEq(v.pqKeyId(), key.id);

        // A thief who has the old key gets nothing, not even together with a real post-quantum signature.
        op = _payment(v);
        bytes32 hash = _hash(v, op);
        bytes memory pq = _signPq(key, hash);
        _refused(v, op, _signEcdsa(OWNER_KEY, hash), pq, key.expanded);
        op.signature = abi.encode(_signEcdsa(newOwnerKey, hash), pq, key.expanded);
        _handle(op);
        assertEq(recipient.balance, 1 ether);
    }

    function test_changeOwner_refusesAnOwnerThatDidNotSign() public {
        PQVaultV3 v = _vault(_key(Algorithm.SLHDSA128S, "first"));
        PQVaultV3 other = _vault(_key(Algorithm.SLHDSA128S, "other"));
        bytes32 hash = v.newOwnerHash(newOwner);
        (uint8 yParity, bytes32 r, bytes32 s) = vm.sign(newOwnerKey, hash);
        uint256 order = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141;
        bytes[7] memory bad = [
            bytes(""),
            new bytes(65),
            _signEcdsa(OWNER_KEY, hash),
            _signEcdsa(newOwnerKey, other.newOwnerHash(newOwner)),
            _signEcdsa(newOwnerKey, v.newOwnerHash(recipient)),
            abi.encodePacked(r, bytes32(order - uint256(s)), yParity == 27 ? uint8(28) : uint8(27)), // the high-s twin
            abi.encodePacked(r, bytes32(uint256(s) | uint256(yParity - 27) << 255)) // the 64-byte form
        ];
        for (uint256 i; i < bad.length; ++i) {
            vm.prank(address(entryPoint));
            vm.expectRevert(PQVaultV3.NewOwnerSignatureInvalid.selector);
            v.changeOwner(newOwner, bad[i]);
        }
        // Nobody signs for the zero address, although `ecrecover` returns it for a bad signature.
        vm.prank(address(entryPoint));
        vm.expectRevert(PQVaultV3.NewOwnerSignatureInvalid.selector);
        v.changeOwner(address(0), new bytes(65));
        bytes memory own = _signEcdsa(OWNER_KEY, v.newOwnerHash(owner));
        vm.prank(address(entryPoint));
        vm.expectRevert(PQVaultV3.SameOwner.selector);
        v.changeOwner(owner, own);
    }

    // --- Audit L-01: a change makes every older signature worthless, also after changing back ---

    function test_keyVersion_endsOldSignatures() public {
        Key memory a = _key(Algorithm.SLHDSA128S, "first");
        Key memory b = _key(Algorithm.FALCON512, "second");
        PQVaultV3 v = _vault(a);

        PackedUserOperation memory old = _payment(v);
        old.nonce = 1 << 64; // an own nonce key, so no other operation uses up its nonce
        _signWith(old, a);
        bytes memory oldOwnerSignature = _signEcdsa(newOwnerKey, v.newOwnerHash(newOwner));
        bytes memory oldKeySignature = _signPq(b, v.newKeyHash(b.algorithm, b.raw));

        _changeWith(v, a, b);
        _changeWith(v, b, a);
        assertEq(v.pqKeyId(), a.id, "back at the first key");
        assertEq(v.keyVersion(), 2);

        vm.prank(bundler, bundler);
        vm.expectRevert(abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA24 signature error"));
        entryPoint.handleOps(_ops(old), beneficiary);
        vm.prank(address(entryPoint));
        vm.expectRevert(PQVaultV3.NewOwnerSignatureInvalid.selector);
        v.changeOwner(newOwner, oldOwnerSignature);
        vm.prank(address(entryPoint));
        vm.expectRevert(PQVaultV3.NewKeySignatureInvalid.selector);
        v.changeAlgorithm(b.algorithm, b.raw, oldKeySignature);
    }

    function test_messages_areBoundToTheChain() public {
        Key memory b = _key(Algorithm.FALCON512, "second");
        PQVaultV3 v = _vault(_key(Algorithm.SLHDSA128S, "first"));
        PackedUserOperation memory op = _payment(v);
        bytes32[3] memory here = [v.operationHash(op, 0), v.newKeyHash(b.algorithm, b.raw), v.newOwnerHash(newOwner)];
        vm.chainId(1);
        assertNotEq(here[0], v.operationHash(op, 0));
        assertNotEq(here[1], v.newKeyHash(b.algorithm, b.raw));
        assertNotEq(here[2], v.newOwnerHash(newOwner));
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount} from "account-abstraction/contracts/core/BaseAccount.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {VerifierCodeV2} from "../../script/VerifierCodeV2.sol";
import {Algorithm, Algorithms} from "../../src/v2/Algorithms.sol";
import {Falcon512Adapter, IFalcon8} from "../../src/v2/Falcon512Adapter.sol";
import {PQVaultFactoryV2} from "../../src/v2/PQVaultFactoryV2.sol";
import {PQVaultV2} from "../../src/v2/PQVaultV2.sol";
import {PQVaultTest} from "../utils/PQVaultTest.sol";

/// @dev The real verifiers, the real EntryPoint and real signatures of all four algorithms. Nothing here is mocked.
contract PQVaultV2Test is PQVaultTest {
    using Algorithms for Algorithm;

    struct Key {
        Algorithm algorithm;
        bytes32 seed;
        bytes raw;
        bytes expanded;
        bytes32 id;
    }

    PQVaultFactoryV2 private factoryV2;

    function setUp() public override {
        _deployInfrastructure(); // the EntryPoint and the ML-DSA-65 verifier, as in version 1
        address keccakHelper = _make(VerifierCodeV2.helper(vm, "vendor/ETHDILITHIUM/test/f1600_170.hex"));
        address falconCore = _make(VerifierCodeV2.falconCore(vm, _make(VerifierCodeV2.falconHelper(vm))));
        factoryV2 = new PQVaultFactoryV2(
            entryPoint,
            ISigVerifier(_make(VerifierCodeV2.mldsa44(vm, keccakHelper))),
            verifier,
            ISigVerifier(_make(VerifierCodeV2.slhdsa(vm))),
            ISigVerifier(address(new Falcon512Adapter(IFalcon8(falconCore))))
        );
        vm.deal(bundler, 100 ether);
    }

    // --- Every algorithm: both signatures are required ---

    function test_everyAlgorithm_paysOnlyWithBothSignatures() public {
        for (uint8 i; i < 4; ++i) {
            Key memory key = _key(Algorithm(i), "first");
            PQVaultV2 v = _vault(key);
            PackedUserOperation memory op = _payment(v);
            bytes32 hash = entryPoint.getUserOpHash(op);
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

            uint256 before = recipient.balance;
            op.signature = abi.encode(ecdsa, pq, key.expanded);
            vm.expectEmit(true, true, true, true, address(v));
            emit PQVaultV2.HybridSignatureVerified(
                hash, key.id, owner, address(v.pqVerifier()), keccak256(ecdsa), keccak256(pq)
            );
            _handle(op);
            assertEq(recipient.balance, before + 1 ether);

            // And not twice.
            vm.prank(bundler, bundler);
            vm.expectRevert();
            entryPoint.handleOps(_ops(op), beneficiary);
        }
    }

    // --- Changing the algorithm ---

    /// From each algorithm to each other one, and to a new key of the same one.
    function test_change_worksBetweenAllAlgorithms() public {
        for (uint8 from; from < 4; ++from) {
            for (uint8 to; to < 4; ++to) {
                Key memory oldKey = _key(Algorithm(from), "first");
                Key memory newKey = _key(Algorithm(to), "second");
                PQVaultV2 v = _vault(oldKey);
                uint64 changes = v.changeCount();
                uint256 snapshot = vm.snapshotState();

                PackedUserOperation memory op = _change(v, newKey, _signPq(newKey, _changeHash(v, newKey)));
                _signWith(op, oldKey);
                vm.expectEmit(true, true, true, true, address(v));
                emit PQVaultV2.AlgorithmChanged(oldKey.algorithm, newKey.algorithm, newKey.id, newKey.raw);
                _handle(op);

                assertEq(uint8(v.algorithm()), to);
                assertEq(v.pqKeyId(), newKey.id);
                assertEq(address(v.pqVerifier()), address(factoryV2.verifierOf(Algorithm(to))));
                assertEq(v.changeCount(), changes + 1);
                assertEq(v.ecdsaOwner(), owner);

                // The old key is worthless now, and the new one works. Address and funds stay.
                op = _payment(v);
                _signWith(op, oldKey);
                (bytes memory e, bytes memory p, bytes memory k) = abi.decode(op.signature, (bytes, bytes, bytes));
                _refused(v, op, e, p, k);
                uint256 before = recipient.balance;
                _signWith(op, newKey);
                _handle(op);
                assertEq(recipient.balance, before + 1 ether);
                vm.revertToState(snapshot);
            }
        }
    }

    /// The point of the vault: with a stolen ECDSA key, nobody can replace the post-quantum key.
    function test_change_needsBothCurrentKeys() public {
        Key memory current = _key(Algorithm.MLDSA65, "first");
        Key memory attacker = _key(Algorithm.SLHDSA128S, "attacker");
        PQVaultV2 v = _vault(current);
        PackedUserOperation memory op = _change(v, attacker, _signPq(attacker, _changeHash(v, attacker)));
        bytes32 hash = entryPoint.getUserOpHash(op);

        _refused(v, op, _signEcdsa(OWNER_KEY, hash), _signPq(attacker, hash), attacker.expanded);
        _refused(v, op, _signEcdsa(uint256(keccak256("stranger")), hash), _signPq(current, hash), current.expanded);
        assertEq(v.pqKeyId(), current.id);
    }

    function test_change_refusesEveryCallerExceptTheEntryPoint() public {
        Key memory current = _key(Algorithm.SLHDSA128S, "first");
        Key memory next = _key(Algorithm.FALCON512, "second");
        PQVaultV2 v = _vault(current);
        bytes memory signature = _signPq(next, _changeHash(v, next));
        address[4] memory callers = [owner, address(factoryV2), address(v), bundler];
        for (uint256 i; i < callers.length; ++i) {
            vm.prank(callers[i]);
            vm.expectPartialRevert(BaseAccount.NotFromEntryPoint.selector);
            v.changeAlgorithm(next.algorithm, next.raw, next.expanded, signature);
        }
    }

    /// A mistake must not lock the vault: the new key has to prove that it works.
    function test_change_refusesANewKeyThatDidNotSign() public {
        PQVaultV2 v = _vault(_key(Algorithm.SLHDSA128S, "first"));
        for (uint8 i; i < 4; ++i) {
            Key memory next = _key(Algorithm(i), "second");
            bytes32 hash = _changeHash(v, next);
            bytes memory good = _signPq(next, hash);
            _changeReverts(v, next, _flip(good, good.length / 2), PQVaultV2.NewKeySignatureInvalid.selector);
            _changeReverts(v, next, "", PQVaultV2.NewKeySignatureInvalid.selector);
            _changeReverts(v, next, _signPq(next, keccak256("x")), PQVaultV2.NewKeySignatureInvalid.selector);
            // The algorithm must fit the key.
            Key memory wrong = _key(Algorithm(i), "second");
            wrong.algorithm = Algorithm((i + 1) % 4);
            wrong.raw = new bytes(wrong.algorithm.rawKeyBytes());
            _changeReverts(v, wrong, good, PQVaultV2.NewKeySignatureInvalid.selector);
            next.raw = bytes.concat(next.raw, hex"00");
            _changeReverts(v, next, good, PQVaultV2.InvalidPublicKeyLength.selector);
        }
        Key memory same = _key(Algorithm.SLHDSA128S, "first");
        _changeReverts(v, same, _signPq(same, _changeHash(v, same)), PQVaultV2.SameKey.selector);
    }

    /// The new key's signature is good for one vault and one change.
    function test_changeHash_isBoundToTheVaultAndTheChange() public {
        Key memory a = _key(Algorithm.SLHDSA128S, "first");
        Key memory b = _key(Algorithm.FALCON512, "second");
        PQVaultV2 v = _vault(a);
        PQVaultV2 other = _vault(_key(Algorithm.SLHDSA128S, "other"));
        bytes32 first = _changeHash(v, b);
        assertNotEq(first, _changeHash(other, b));
        vm.chainId(1);
        assertNotEq(first, _changeHash(v, b));
        vm.chainId(31337);

        _changeWith(v, a, b);
        _changeWith(v, b, a);
        assertEq(v.pqKeyId(), a.id, "back at the first key");
        assertNotEq(first, _changeHash(v, b), "an old signature of the new key can't be used again");
    }

    /// A failed change costs its fee, and leaves the vault as it was.
    function test_change_thatFailsLeavesTheVaultUsable() public {
        Key memory a = _key(Algorithm.FALCON512, "first");
        Key memory b = _key(Algorithm.SLHDSA128S, "second");
        PQVaultV2 v = _vault(a);
        PackedUserOperation memory op = _change(v, b, new bytes(7856));
        _signWith(op, a);
        _handle(op);
        assertEq(v.pqKeyId(), a.id);
        assertEq(v.changeCount(), 0);
        op = _payment(v);
        _signWith(op, a);
        _handle(op);
        assertEq(recipient.balance, 1 ether);
    }

    // --- Factory ---

    function test_factory_predictsAndIsIdempotent() public {
        for (uint8 i; i < 4; ++i) {
            Key memory key = _key(Algorithm(i), "factory");
            address predicted = factoryV2.predictVault(owner, key.algorithm, key.id, key.raw);
            vm.expectEmit(true, true, true, true, address(factoryV2));
            emit PQVaultFactoryV2.VaultCreated(predicted, owner, key.id, key.algorithm, key.raw);
            assertEq(factoryV2.createVault(owner, key.algorithm, key.id, key.raw), predicted);
            vm.prank(makeAddr("front-runner"));
            assertEq(factoryV2.createVault(owner, key.algorithm, key.id, key.raw), predicted);
            assertNotEq(factoryV2.predictVault(bundler, key.algorithm, key.id, key.raw), predicted);
            assertNotEq(factoryV2.predictVault(owner, key.algorithm, keccak256("x"), key.raw), predicted);
        }
    }

    function test_factory_refusesBadArguments() public {
        Key memory key = _key(Algorithm.SLHDSA128S, "first");
        vm.expectRevert(PQVaultV2.ZeroOwner.selector);
        factoryV2.createVault(address(0), key.algorithm, key.id, key.raw);
        vm.expectRevert(PQVaultV2.ZeroPqKeyId.selector);
        factoryV2.createVault(owner, key.algorithm, bytes32(0), key.raw);
        vm.expectRevert(abi.encodeWithSelector(PQVaultFactoryV2.InvalidPublicKeyLength.selector, 32));
        factoryV2.createVault(owner, Algorithm.MLDSA65, key.id, key.raw);
        address empty = makeAddr("no code");
        vm.expectRevert(abi.encodeWithSelector(PQVaultFactoryV2.NotAContract.selector, empty));
        new PQVaultFactoryV2(entryPoint, verifier, verifier, verifier, ISigVerifier(empty));
    }

    /// ERC-7562: during validation, a vault reads no storage but its own.
    function test_validation_readsOnlyTheVaultsStorage() public {
        for (uint8 i; i < 4; ++i) {
            Key memory key = _key(Algorithm(i), "first");
            PQVaultV2 v = _vault(key);
            PackedUserOperation memory op = _payment(v);
            bytes32 hash = entryPoint.getUserOpHash(op);
            _signWith(op, key);
            address used = address(v.pqVerifier());
            vm.record();
            vm.prank(address(entryPoint));
            assertEq(v.validateUserOp(op, hash, 0), 0);
            (bytes32[] memory reads, bytes32[] memory writes) = vm.accesses(used);
            assertEq(reads.length + writes.length, 0);
            (reads, writes) = vm.accesses(address(factoryV2));
            assertEq(reads.length + writes.length, 0);
            (, writes) = vm.accesses(address(v));
            assertEq(writes.length, 0);
        }
    }

    // --- Helpers ---

    function _make(bytes memory initCode) private returns (address deployed) {
        assembly ("memory-safe") {
            deployed := create(0, add(initCode, 32), mload(initCode))
        }
        require(deployed != address(0), "deployment failed");
    }

    function _pq(string memory command, Algorithm algorithm, bytes32 seed, bytes32 hash)
        private
        returns (bytes memory)
    {
        string[] memory cmd = new string[](6);
        (cmd[0], cmd[1], cmd[2]) = ("node", "contracts/test/utils/pq.mjs", command);
        (cmd[3], cmd[4], cmd[5]) = (vm.toString(uint8(algorithm)), vm.toString(seed), vm.toString(hash));
        return vm.ffi(cmd);
    }

    function _key(Algorithm algorithm, string memory name) private returns (Key memory key) {
        key.algorithm = algorithm;
        key.seed = keccak256(bytes(name));
        (key.raw, key.expanded) = abi.decode(_pq("key", algorithm, key.seed, 0), (bytes, bytes));
        key.id = keccak256(key.expanded);
    }

    function _signPq(Key memory key, bytes32 hash) private returns (bytes memory) {
        return _pq("sign", key.algorithm, key.seed, hash);
    }

    function _vault(Key memory key) private returns (PQVaultV2 v) {
        v = PQVaultV2(payable(factoryV2.createVault(owner, key.algorithm, key.id, key.raw)));
        vm.deal(address(v), 10 ether);
    }

    function _payment(PQVaultV2 v) private view returns (PackedUserOperation memory) {
        return _op(address(v), abi.encodeCall(BaseAccount.execute, (recipient, 1 ether, "")));
    }

    function _changeHash(PQVaultV2 v, Key memory key) private view returns (bytes32) {
        return v.changeHash(key.algorithm, key.id);
    }

    function _change(PQVaultV2 v, Key memory key, bytes memory signature)
        private
        view
        returns (PackedUserOperation memory op)
    {
        op = _op(
            address(v), abi.encodeCall(PQVaultV2.changeAlgorithm, (key.algorithm, key.raw, key.expanded, signature))
        );
        op.accountGasLimits = _pack(3_000_000, 3_000_000);
    }

    function _changeWith(PQVaultV2 v, Key memory current, Key memory next) private {
        PackedUserOperation memory op = _change(v, next, _signPq(next, _changeHash(v, next)));
        _signWith(op, current);
        _handle(op);
        assertEq(v.pqKeyId(), next.id);
    }

    function _changeReverts(PQVaultV2 v, Key memory key, bytes memory signature, bytes4 error) private {
        vm.prank(address(entryPoint));
        vm.expectPartialRevert(error);
        v.changeAlgorithm(key.algorithm, key.raw, key.expanded, signature);
    }

    function _signWith(PackedUserOperation memory op, Key memory key) private {
        bytes32 hash = entryPoint.getUserOpHash(op);
        op.signature = abi.encode(_signEcdsa(OWNER_KEY, hash), _signPq(key, hash), key.expanded);
    }

    /// @dev The vault reports a signature failure without an event, and the EntryPoint refuses the operation.
    function _refused(PQVaultV2 v, PackedUserOperation memory op, bytes memory ecdsa, bytes memory pq, bytes memory key)
        private
    {
        op.signature = abi.encode(ecdsa, pq, key);
        bytes32 hash = entryPoint.getUserOpHash(op);
        vm.recordLogs();
        vm.prank(address(entryPoint));
        assertEq(v.validateUserOp(op, hash, 0), 1, "must report SIG_VALIDATION_FAILED");
        assertEq(vm.getRecordedLogs().length, 0, "no event for a failed signature");
        vm.prank(bundler, bundler);
        vm.expectRevert(abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA24 signature error"));
        entryPoint.handleOps(_ops(op), beneficiary);
    }

    function _flip(bytes memory data, uint256 position) private pure returns (bytes memory copy) {
        copy = bytes.concat(data);
        copy[position] ^= 0x01;
    }
}

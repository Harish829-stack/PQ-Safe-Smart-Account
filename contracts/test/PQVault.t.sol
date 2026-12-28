// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IAggregator} from "account-abstraction/contracts/interfaces/IAggregator.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {BaseAccount} from "account-abstraction/contracts/core/BaseAccount.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {PQVault} from "../src/PQVault.sol";
import {PQVaultTest} from "./utils/PQVaultTest.sol";

contract PQVaultUnitTest is PQVaultTest {
    bytes private constant AA24 = abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA24 signature error");
    bytes private constant AA25 =
        abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA25 invalid account nonce");

    // --- Both signatures valid ---

    function test_bothValid_executesAndEmitsExactlyOneEvent() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        bytes32 hash = entryPoint.getUserOpHash(op);
        (bytes memory ecdsa, bytes memory mldsa,) = abi.decode(op.signature, (bytes, bytes, bytes));

        vm.recordLogs();
        vm.expectEmit(true, true, true, true, address(vault));
        emit PQVault.HybridSignatureVerified(
            hash, pqKey.id, owner, address(verifier), keccak256(ecdsa), keccak256(mldsa)
        );
        _handle(op);

        assertEq(_countVaultEvents(vm.getRecordedLogs()), 1);
        assertEq(recipient.balance, 1 ether);
        assertEq(entryPoint.getNonce(address(vault), 0), 1);
    }

    function test_bothValid_batchTransfersEthAndTokens() public {
        TestToken token = new TestToken(address(vault), 100);
        BaseAccount.Call[] memory calls = new BaseAccount.Call[](2);
        calls[0] = BaseAccount.Call(recipient, 1 ether, "");
        calls[1] = BaseAccount.Call(address(token), 0, abi.encodeCall(token.transfer, (recipient, 40)));
        PackedUserOperation memory op = _op(address(vault), abi.encodeCall(BaseAccount.executeBatch, (calls)));
        _sign(op);
        _handle(op);
        assertEq(recipient.balance, 1 ether);
        assertEq(token.balanceOf(recipient), 40);
    }

    function test_bothValid_canWithdrawTheEntryPointDeposit() public {
        entryPoint.depositTo{value: 1 ether}(address(vault));
        PackedUserOperation memory op = _op(
            address(vault),
            abi.encodeCall(
                BaseAccount.execute,
                (address(entryPoint), 0, abi.encodeCall(entryPoint.withdrawTo, (payable(recipient), 0.5 ether)))
            )
        );
        _sign(op);
        _handle(op);
        assertEq(recipient.balance, 0.5 ether);
    }

    /// The signatures were genuine, so the event stays and the fee is paid, but the failed calls leave no trace.
    function test_bothValid_failingBatchIsRolledBackAsAWhole() public {
        BaseAccount.Call[] memory calls = new BaseAccount.Call[](2);
        calls[0] = BaseAccount.Call(recipient, 1 ether, "");
        calls[1] = BaseAccount.Call(address(vault), 0, hex"deadbeef");
        PackedUserOperation memory op = _op(address(vault), abi.encodeCall(BaseAccount.executeBatch, (calls)));
        _sign(op);
        vm.recordLogs();
        _handle(op);
        assertEq(_countVaultEvents(vm.getRecordedLogs()), 1);
        assertEq(recipient.balance, 0);
        assertEq(entryPoint.getNonce(address(vault), 0), 1);
    }

    // --- One signature is not enough ---

    function test_ecdsaOnly_fails() public {
        PackedUserOperation memory op = _transfer(1 ether);
        bytes memory ecdsa = _signEcdsa(OWNER_KEY, entryPoint.getUserOpHash(op));
        op.signature = abi.encode(ecdsa, "", pqKey.expanded);
        _assertSignatureFails(op);
        op.signature = abi.encode(ecdsa, "", "");
        _assertSignatureFails(op);
        op.signature = abi.encode(ecdsa, new bytes(3309), pqKey.expanded);
        _assertSignatureFails(op);
    }

    function test_mldsaOnly_fails() public {
        PackedUserOperation memory op = _transfer(1 ether);
        bytes memory mldsa = _signMldsa(pqKey.seed, entryPoint.getUserOpHash(op));
        op.signature = abi.encode("", mldsa, pqKey.expanded);
        _assertSignatureFails(op);
        op.signature = abi.encode(new bytes(65), mldsa, pqKey.expanded);
        _assertSignatureFails(op);
    }

    function test_wrongEcdsaKey_fails() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        bytes32 hash = entryPoint.getUserOpHash(op);
        (, bytes memory mldsa,) = abi.decode(op.signature, (bytes, bytes, bytes));
        op.signature = abi.encode(_signEcdsa(uint256(keccak256("stranger")), hash), mldsa, pqKey.expanded);
        _assertSignatureFails(op);
    }

    function test_wrongMldsaKey_fails() public {
        PackedUserOperation memory op = _transfer(1 ether);
        bytes32 hash = entryPoint.getUserOpHash(op);
        bytes memory ecdsa = _signEcdsa(OWNER_KEY, hash);
        MldsaKey memory other = _mldsaKey(keccak256("another ML-DSA key"));
        bytes memory otherSignature = _signMldsa(other.seed, hash);

        // Another key's signature under the committed key.
        op.signature = abi.encode(ecdsa, otherSignature, pqKey.expanded);
        _assertSignatureFails(op);

        // A key and a signature that match each other, but not the commitment.
        assertEq(verifier.verify(other.expanded, hash, otherSignature), verifier.verify.selector);
        op.signature = abi.encode(ecdsa, otherSignature, other.expanded);
        _assertSignatureFails(op);
    }

    function test_swappedSignatures_fail() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        (bytes memory ecdsa, bytes memory mldsa,) = abi.decode(op.signature, (bytes, bytes, bytes));
        op.signature = abi.encode(mldsa, ecdsa, pqKey.expanded);
        _assertSignatureFails(op);
    }

    // --- The key commitment ---

    /// For some keys anyone can sign. The verifier accepts such a forgery, and only the vault's commitment stops it.
    function test_forgeryUnderADishonestKey_isStoppedByTheCommitment() public {
        PackedUserOperation memory op = _transfer(1 ether);
        bytes32 hash = entryPoint.getUserOpHash(op);
        bytes memory dishonestKey = _ffi("dishonest-key", "", "");
        bytes memory forged = _ffi("forge", vm.toString(hash), "");
        assertEq(verifier.verify(dishonestKey, hash, forged), verifier.verify.selector, "the forgery must be real");

        op.signature = abi.encode(_signEcdsa(OWNER_KEY, hash), forged, dishonestKey);
        _assertSignatureFails(op);
    }

    function test_allZeroOrResizedKey_fails() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        (bytes memory ecdsa, bytes memory mldsa,) = abi.decode(op.signature, (bytes, bytes, bytes));
        bytes[4] memory keys =
            [new bytes(38_112), bytes(""), bytes.concat(pqKey.expanded, hex"00"), _truncate(pqKey.expanded, 1)];
        for (uint256 i; i < keys.length; ++i) {
            op.signature = abi.encode(ecdsa, mldsa, keys[i]);
            _assertSignatureFails(op);
        }
    }

    /// The verifier would accept another encoding of the same key (a field plus q). The vault does not.
    function test_otherEncodingOfTheSameKey_fails() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        bytes32 hash = entryPoint.getUserOpHash(op);
        (bytes memory ecdsa, bytes memory mldsa,) = abi.decode(op.signature, (bytes, bytes, bytes));
        bytes memory key = bytes.concat(pqKey.expanded);
        uint256 word;
        assembly ("memory-safe") {
            word := mload(add(key, 64)) // the first eight 32-bit fields
        }
        word += 8_380_417;
        assembly ("memory-safe") {
            mstore(add(key, 64), word)
        }
        assertEq(verifier.verify(key, hash, mldsa), verifier.verify.selector, "the verifier accepts this encoding");
        op.signature = abi.encode(ecdsa, mldsa, key);
        _assertSignatureFails(op);
    }

    // --- Malformed input ---

    function test_wrongLengths_fail() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        (bytes memory ecdsa, bytes memory mldsa,) = abi.decode(op.signature, (bytes, bytes, bytes));
        // The vault refuses these by itself. OpenZeppelin and the verifier would refuse them too.
        vm.expectCall(address(verifier), abi.encodePacked(verifier.verify.selector), 0);
        bytes[3] memory ecdsaCases = [_truncate(ecdsa, 1), bytes.concat(ecdsa, hex"00"), _compact(ecdsa)];
        for (uint256 i; i < ecdsaCases.length; ++i) {
            op.signature = abi.encode(ecdsaCases[i], mldsa, pqKey.expanded);
            _assertSignatureFails(op);
        }
        bytes[2] memory mldsaCases = [_truncate(mldsa, 1), bytes.concat(mldsa, hex"00")];
        for (uint256 i; i < mldsaCases.length; ++i) {
            op.signature = abi.encode(ecdsa, mldsaCases[i], pqKey.expanded);
            _assertSignatureFails(op);
        }
    }

    function test_highS_fails() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        bytes32 hash = entryPoint.getUserOpHash(op);
        (bytes memory ecdsa, bytes memory mldsa,) = abi.decode(op.signature, (bytes, bytes, bytes));
        (bytes32 r, bytes32 s, uint8 v) = _split(ecdsa);
        bytes32 highS = bytes32(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        assertEq(ecrecover(hash, flippedV, r, highS), owner, "the high-s twin recovers to the owner");
        op.signature = abi.encode(abi.encodePacked(r, highS, flippedV), mldsa, pqKey.expanded);
        _assertSignatureFails(op);
    }

    function test_invalidV_fails() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        (bytes memory ecdsa, bytes memory mldsa,) = abi.decode(op.signature, (bytes, bytes, bytes));
        (bytes32 r, bytes32 s, uint8 v) = _split(ecdsa);
        uint8[4] memory cases = [0, 1, 29, v == 27 ? 28 : 27];
        for (uint256 i; i < cases.length; ++i) {
            op.signature = abi.encode(abi.encodePacked(r, s, cases[i]), mldsa, pqKey.expanded);
            _assertSignatureFails(op);
        }
    }

    function test_malformedAbi_isRefused() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        bytes memory good = op.signature;
        bytes[5] memory cases = [
            bytes(""),
            hex"deadbeef",
            _truncate(good, 64),
            abi.encodePacked(type(uint256).max, type(uint256).max, type(uint256).max),
            abi.encodePacked(uint256(96), uint256(96), uint256(96), type(uint256).max)
        ];
        for (uint256 i; i < cases.length; ++i) {
            op.signature = cases[i];
            // The decoder's own revert data differs from case to case. The outcome does not.
            bytes memory reason = _assertRefused(op, "");
            assertEq(bytes4(reason), IEntryPoint.FailedOpWithRevert.selector);
        }
    }

    // --- The signatures cover everything ---

    function test_replay_isRefused() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        _handle(op);
        _assertRefused(op, AA25);
    }

    function test_anyChangedField_fails() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        bytes memory signed = abi.encode(op);

        op.callData = abi.encodeCall(BaseAccount.execute, (bundler, 1 ether, ""));
        _assertSignatureFails(op);

        op = abi.decode(signed, (PackedUserOperation));
        op.callData = abi.encodeCall(BaseAccount.execute, (recipient, 2 ether, ""));
        _assertSignatureFails(op);

        op = abi.decode(signed, (PackedUserOperation));
        op.nonce = 1 << 64; // the first nonce of another, unused key
        _assertSignatureFails(op);

        op = abi.decode(signed, (PackedUserOperation));
        op.accountGasLimits = _pack(3_000_001, 500_000);
        _assertSignatureFails(op);

        op = abi.decode(signed, (PackedUserOperation));
        op.accountGasLimits = _pack(3_000_000, 500_001);
        _assertSignatureFails(op);

        op = abi.decode(signed, (PackedUserOperation));
        op.preVerificationGas += 1;
        _assertSignatureFails(op);

        op = abi.decode(signed, (PackedUserOperation));
        op.gasFees = _pack(2 gwei, 2 gwei);
        _assertSignatureFails(op);
    }

    function test_anotherVault_fails() public {
        // The same keys under another salt give another vault, as a second factory would.
        PQVault other = new PQVault(entryPoint, owner, pqKey.id, verifier);
        vm.deal(address(other), 10 ether);
        PackedUserOperation memory op = _signedTransfer(1 ether);
        op.sender = address(other);
        _assertRefused(op, AA24);
        assertEq(address(other).balance, 10 ether);
    }

    function test_anotherChain_fails() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        vm.chainId(1);
        _assertSignatureFails(op);
    }

    function test_anotherEntryPoint_fails() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        IEntryPoint other = _deployEntryPoint();
        uint256 funds = _funds();

        // The vault listens to one EntryPoint only.
        vm.prank(bundler, bundler);
        vm.expectRevert(
            abi.encodeWithSelector(
                IEntryPoint.FailedOpWithRevert.selector,
                0,
                "AA23 reverted",
                abi.encodeWithSelector(
                    BaseAccount.NotFromEntryPoint.selector, address(other), address(vault), address(entryPoint)
                )
            )
        );
        other.handleOps(_ops(op), beneficiary);
        assertEq(_funds(), funds);

        // And a signature for one EntryPoint is worthless at a vault that uses the other.
        PQVault twin = new PQVault(other, owner, pqKey.id, verifier);
        vm.deal(address(twin), 10 ether);
        op.sender = address(twin);
        vm.prank(bundler, bundler);
        vm.expectRevert(AA24);
        other.handleOps(_ops(op), beneficiary);
    }

    // --- No other way in ---

    function test_directCalls_areRefused() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        bytes32 hash = entryPoint.getUserOpHash(op);
        address[3] memory callers = [owner, bundler, address(factory)];
        for (uint256 i; i < callers.length; ++i) {
            bytes memory err = abi.encodeWithSelector(
                BaseAccount.NotFromEntryPoint.selector, callers[i], address(vault), address(entryPoint)
            );
            vm.startPrank(callers[i]);
            vm.expectRevert(err);
            vault.execute(recipient, 1 ether, "");
            vm.expectRevert(err);
            vault.executeBatch(new BaseAccount.Call[](1));
            vm.expectRevert(err);
            vault.validateUserOp(op, hash, 0);
            vm.stopPrank();
        }
        assertEq(address(vault).balance, 10 ether);
    }

    /// `aggregator = address(1)` equals SIG_VALIDATION_FAILED, so an EntryPoint that allowed it would accept bad signatures.
    function test_aggregatorCannotAbsorbASignatureFailure() public {
        PackedUserOperation memory op = _transfer(1 ether);
        bytes32 hash = entryPoint.getUserOpHash(op);
        op.signature = abi.encode(_signEcdsa(OWNER_KEY, hash), new bytes(3309), pqKey.expanded);
        IEntryPoint.UserOpsPerAggregator[] memory groups = new IEntryPoint.UserOpsPerAggregator[](1);
        groups[0] = IEntryPoint.UserOpsPerAggregator(_ops(op), IAggregator(address(1)), "");
        vm.prank(bundler, bundler);
        vm.expectRevert(abi.encodeWithSelector(IEntryPoint.SignatureValidationFailed.selector, address(1)));
        entryPoint.handleAggregatedOps(groups, beneficiary);
        assertEq(address(vault).balance, 10 ether);
    }

    function test_recipientCannotReenter() public {
        Reenterer attacker = new Reenterer(vault);
        PackedUserOperation memory op =
            _op(address(vault), abi.encodeCall(BaseAccount.execute, (address(attacker), 1 ether, "")));
        _sign(op);
        _handle(op);
        assertEq(address(attacker).balance, 1 ether, "only the signed amount");
        assertTrue(attacker.tried());
        assertFalse(attacker.succeeded());
    }

    // --- Creation and views ---

    function test_constructor_rejectsZeroOwnerAndZeroKeyId() public {
        vm.expectRevert(PQVault.ZeroOwner.selector);
        new PQVault(entryPoint, address(0), pqKey.id, verifier);
        vm.expectRevert(PQVault.ZeroPqKeyId.selector);
        new PQVault(entryPoint, owner, bytes32(0), verifier);
    }

    function test_receivesEthFromAnyone() public {
        uint256 before = address(vault).balance;
        hoax(makeAddr("depositor"), 1 ether);
        (bool success,) = address(vault).call{value: 1 ether}("");
        assertTrue(success);
        assertEq(address(vault).balance, before + 1 ether);
    }

    function test_securityProfile() public view {
        (
            string memory classicalScheme,
            string memory postQuantumScheme,
            string memory standard,
            uint8 nistCategory,
            address pqVerifier,
            bytes32 pqKeyId
        ) = vault.securityProfile();
        assertEq(classicalScheme, "ECDSA-secp256k1");
        assertEq(postQuantumScheme, "ML-DSA-65");
        assertEq(standard, "NIST FIPS 204");
        assertEq(nistCategory, 3);
        assertEq(pqVerifier, address(verifier));
        assertEq(pqKeyId, pqKey.id);
        assertEq(vault.ecdsaOwner(), owner);
        assertEq(address(vault.entryPoint()), address(entryPoint));
    }

    // --- Gas estimation ---

    /// A bundler estimates with a sample: a genuine ML-DSA signature by a throwaway key, and an unrelated ECDSA signature.
    function test_sampleSignature_costsAsMuchAsARealOne() public {
        PackedUserOperation memory op = _signedTransfer(1 ether);
        uint256 realGas = _validationGas(op);
        op.signature = abi.encode(
            _signEcdsa(uint256(keccak256("unrelated")), keccak256("unrelated")),
            _signMldsa(keccak256("throwaway"), keccak256("unrelated")),
            pqKey.expanded
        );
        uint256 sampleGas = _validationGas(op);
        emit log_named_uint("validateUserOp gas, real signature", realGas);
        emit log_named_uint("validateUserOp gas, sample signature", sampleGas);
        assertGt(sampleGas, 1_000_000, "the estimate must include the ML-DSA verification");
        assertApproxEqRel(sampleGas, realGas, 0.03e18);
    }

    function _validationGas(PackedUserOperation memory op) private returns (uint256 used) {
        bytes32 hash = entryPoint.getUserOpHash(op);
        bytes memory data = abi.encodeCall(vault.validateUserOp, (op, hash, 0));
        vm.prank(address(entryPoint));
        used = gasleft();
        (bool ok,) = address(vault).call(data);
        used -= gasleft();
        assertTrue(ok);
    }

    // --- Helpers ---

    function _truncate(bytes memory data, uint256 by) private pure returns (bytes memory out) {
        out = bytes.concat(data);
        assembly ("memory-safe") {
            mstore(out, sub(mload(out), by))
        }
    }

    function _split(bytes memory signature) private pure returns (bytes32 r, bytes32 s, uint8 v) {
        assembly ("memory-safe") {
            r := mload(add(signature, 32))
            s := mload(add(signature, 64))
            v := byte(0, mload(add(signature, 96)))
        }
    }

    /// @dev EIP-2098
    function _compact(bytes memory signature) private pure returns (bytes memory) {
        (bytes32 r, bytes32 s, uint8 v) = _split(signature);
        return abi.encodePacked(r, bytes32(uint256(s) | uint256(v - 27) << 255));
    }
}

contract TestToken is ERC20("Test", "TEST") {
    constructor(address to, uint256 amount) {
        _mint(to, amount);
    }
}

contract Reenterer {
    PQVault private immutable _VAULT;
    bool public tried;
    bool public succeeded;

    constructor(PQVault vault_) {
        _VAULT = vault_;
    }

    receive() external payable {
        tried = true;
        (succeeded,) = address(_VAULT).call(abi.encodeCall(BaseAccount.execute, (address(this), 1 ether, "")));
    }
}

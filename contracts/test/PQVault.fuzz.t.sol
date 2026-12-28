// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount} from "account-abstraction/contracts/core/BaseAccount.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {PQVaultTest} from "./utils/PQVaultTest.sol";

/// @dev Each case starts from one genuine operation, signed once in setUp, and changes something about it.
contract PQVaultFuzzTest is PQVaultTest {
    bytes private signed;
    bytes private ecdsa;
    bytes private mldsa;

    function setUp() public override {
        super.setUp();
        PackedUserOperation memory op = _signedTransfer(1 ether);
        signed = abi.encode(op);
        (ecdsa, mldsa,) = abi.decode(op.signature, (bytes, bytes, bytes));
    }

    /// The starting point is valid, so every failure below comes from the change alone.
    function test_startingPoint_isValid() public {
        _handle(_genuine());
        assertEq(recipient.balance, 1 ether);
    }

    function testFuzz_anyFlippedBitInTheMldsaSignature_fails(uint256 bit) public {
        bytes memory changed = mldsa;
        _flip(changed, bit);
        _assertFailsWith(ecdsa, changed, pqKey.expanded);
    }

    function testFuzz_anyFlippedBitInTheEcdsaSignature_fails(uint256 bit) public {
        bytes memory changed = ecdsa;
        _flip(changed, bit);
        _assertFailsWith(changed, mldsa, pqKey.expanded);
    }

    function testFuzz_anyFlippedBitInTheKey_fails(uint256 bit) public {
        bytes memory changed = pqKey.expanded;
        _flip(changed, bit);
        _assertFailsWith(ecdsa, mldsa, changed);
    }

    function testFuzz_anyOtherEcdsaSigner_fails(uint256 key) public {
        key = bound(key, 1, 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364140);
        vm.assume(key != OWNER_KEY);
        _assertFailsWith(_signEcdsa(key, entryPoint.getUserOpHash(_genuine())), mldsa, pqKey.expanded);
    }

    function testFuzz_randomSignatures_fail(bytes32 seed, uint16 ecdsaLength, uint16 mldsaLength) public {
        _assertFailsWith(_random(seed, ecdsaLength % 130), _random(~seed, mldsaLength % 6620), pqKey.expanded);
        _assertFailsWith(_random(seed, 65), _random(~seed, 3309), pqKey.expanded);
    }

    function testFuzz_changedCall_fails(address target, uint256 value, bytes calldata data) public {
        vm.assume(!(target == recipient && value == 1 ether && data.length == 0));
        PackedUserOperation memory op = _genuine();
        op.callData = abi.encodeCall(BaseAccount.execute, (target, value, data));
        _assertSignatureFails(op);
    }

    function testFuzz_changedNonceOrGas_fails(uint8 field, uint64 delta) public {
        vm.assume(delta != 0);
        PackedUserOperation memory op = _genuine();
        field %= 4;
        if (field == 0) {
            op.nonce += uint256(delta) << 64; // another nonce key, which is unused and so valid by itself
        } else if (field == 1) {
            op.preVerificationGas += delta % 1_000_000 + 1;
        } else if (field == 2) {
            op.accountGasLimits = _pack(3_000_000, 500_000 + uint128(delta % 1_000_000) + 1);
        } else {
            op.gasFees = _pack(1 gwei, 1 gwei + uint128(delta % 1 gwei) + 1);
        }
        _assertSignatureFails(op);
    }

    /// Random bytes in place of the encoding are refused, whether or not they decode.
    function testFuzz_randomEncoding_isRefused(bytes calldata encoding) public {
        PackedUserOperation memory op = _genuine();
        op.signature = encoding;
        _assertRefused(op, "");
    }

    /// Both signatures valid: exactly the signed amount moves.
    /// forge-config: default.fuzz.runs = 24
    function testFuzz_genuineTransfer_movesTheSignedAmount(uint256 amount) public {
        amount = bound(amount, 0, 9 ether);
        PackedUserOperation memory op = _signedTransfer(amount);
        _handle(op);
        assertEq(recipient.balance, amount);
    }

    function _genuine() private view returns (PackedUserOperation memory) {
        return abi.decode(signed, (PackedUserOperation));
    }

    function _assertFailsWith(bytes memory e, bytes memory m, bytes memory key) private {
        PackedUserOperation memory op = _genuine();
        op.signature = abi.encode(e, m, key);
        _assertSignatureFails(op);
    }

    function _flip(bytes memory data, uint256 bit) private pure {
        bit = bound(bit, 0, data.length * 8 - 1);
        data[bit / 8] ^= bytes1(uint8(1 << (bit % 8)));
    }

    function _random(bytes32 seed, uint256 length) private pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i; i < length; ++i) {
            out[i] = keccak256(abi.encode(seed, i / 32))[i % 32];
        }
    }
}

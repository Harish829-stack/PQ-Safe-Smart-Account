// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount, PackedUserOperation} from "account-abstraction/contracts/core/BaseAccount.sol";
import {UserOperationLib} from "account-abstraction/contracts/core/UserOperationLib.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Algorithm} from "../v2/Algorithms.sol";

/// @dev The functions of {PQVaultV3} that change who can use it.
interface IVaultChanges {
    function changeAlgorithm(Algorithm newAlgorithm, bytes calldata publicKey, bytes calldata newKeySignature) external;
    function changeOwner(address newOwner, bytes calldata newOwnerSignature) external;
}

/**
 * @title VaultMessages
 * @notice The EIP-712 messages that the keys of a {PQVaultV3} sign, so that a wallet can show "0.01 ETH" and an address
 *         instead of a hash. The vault builds each message itself, from the call that it is about to run. So what a
 *         wallet showed is what happens, and a call that has no message here can't be approved at all.
 * @dev    `maxFee` is the most that the vault can pay for the operation. `keyVersion` makes a signature worthless after
 *         a change of either key. `userOpHash` covers every other field, the EntryPoint and its nonce.
 */
library VaultMessages {
    using UserOperationLib for PackedUserOperation;

    bytes32 private constant PAYMENT =
        keccak256("Payment(string amount,address to,string maxFee,uint256 keyVersion,bytes32 userOpHash)");
    bytes32 private constant CONTRACT_CALL = keccak256(
        "ContractCall(address to,string amount,bytes data,string maxFee,uint256 keyVersion,bytes32 userOpHash)"
    );
    bytes32 private constant BATCH = keccak256(
        "Batch(Call[] calls,string maxFee,uint256 keyVersion,bytes32 userOpHash)Call(address to,string amount,bytes data)"
    );
    bytes32 private constant CALL = keccak256("Call(address to,string amount,bytes data)");
    bytes32 private constant CHANGE_ALGORITHM = keccak256(
        "ChangeAlgorithm(string newAlgorithm,bytes16 newKeyId,string maxFee,uint256 keyVersion,bytes32 userOpHash)"
    );
    bytes32 private constant CHANGE_OWNER =
        keccak256("ChangeOwner(address newOwner,string maxFee,uint256 keyVersion,bytes32 userOpHash)");

    bytes32 private constant NEW_KEY = keccak256("BecomeVaultKey(string algorithm,bytes16 keyId,uint256 keyVersion)");
    bytes32 private constant NEW_OWNER = keccak256("BecomeVaultOwner(address owner,uint256 keyVersion)");

    error UnknownCall();

    /// @notice The struct hash that both current keys sign for an operation.
    function operation(PackedUserOperation calldata userOp, bytes32 userOpHash, uint256 keyVersion)
        internal
        pure
        returns (bytes32)
    {
        bytes calldata callData = userOp.callData;
        if (callData.length < 4) revert UnknownCall();
        bytes4 selector = bytes4(callData[0:4]);
        bytes32 fee = keccak256(bytes(_maxFee(userOp)));

        if (selector == BaseAccount.execute.selector) {
            (address to, uint256 value, bytes memory data) = abi.decode(callData[4:], (address, uint256, bytes));
            bytes32 amount = keccak256(bytes(etherText(value)));
            if (data.length == 0) return keccak256(abi.encode(PAYMENT, amount, to, fee, keyVersion, userOpHash));
            return keccak256(abi.encode(CONTRACT_CALL, to, amount, keccak256(data), fee, keyVersion, userOpHash));
        }
        if (selector == BaseAccount.executeBatch.selector) {
            BaseAccount.Call[] memory calls = abi.decode(callData[4:], (BaseAccount.Call[]));
            bytes32[] memory hashes = new bytes32[](calls.length);
            for (uint256 i; i < calls.length; ++i) {
                bytes32 amount = keccak256(bytes(etherText(calls[i].value)));
                hashes[i] = keccak256(abi.encode(CALL, calls[i].target, amount, keccak256(calls[i].data)));
            }
            return keccak256(abi.encode(BATCH, keccak256(abi.encodePacked(hashes)), fee, keyVersion, userOpHash));
        }
        if (selector == IVaultChanges.changeAlgorithm.selector) {
            (Algorithm algorithm, bytes memory publicKey,) = abi.decode(callData[4:], (Algorithm, bytes, bytes));
            return keccak256(
                abi.encode(
                    CHANGE_ALGORITHM,
                    keccak256(bytes(algorithmName(algorithm))),
                    keyId(publicKey),
                    fee,
                    keyVersion,
                    userOpHash
                )
            );
        }
        if (selector == IVaultChanges.changeOwner.selector) {
            (address nextOwner,) = abi.decode(callData[4:], (address, bytes));
            return keccak256(abi.encode(CHANGE_OWNER, nextOwner, fee, keyVersion, userOpHash));
        }
        revert UnknownCall();
    }

    /// @notice The struct hash that a new post-quantum key signs before a vault takes it.
    function newKey(Algorithm algorithm, bytes memory publicKey, uint256 keyVersion) internal pure returns (bytes32) {
        return keccak256(abi.encode(NEW_KEY, keccak256(bytes(algorithmName(algorithm))), keyId(publicKey), keyVersion));
    }

    /// @notice The struct hash that a new ECDSA owner signs before a vault takes it.
    function newOwner(address owner, uint256 keyVersion) internal pure returns (bytes32) {
        return keccak256(abi.encode(NEW_OWNER, owner, keyVersion));
    }

    /// @dev The key ID that the PQ Signer Snap shows. For people to compare: `userOpHash` covers the whole key.
    function keyId(bytes memory publicKey) internal pure returns (bytes16) {
        return bytes16(sha256(publicKey));
    }

    /// @dev The names that the PQ Signer Snap shows.
    function algorithmName(Algorithm algorithm) internal pure returns (string memory) {
        if (algorithm == Algorithm.MLDSA44) return "ML-DSA-44";
        if (algorithm == Algorithm.MLDSA65) return "ML-DSA-65";
        if (algorithm == Algorithm.SLHDSA128S) return "SLH-DSA-SHA2-128s";
        return "Falcon-512";
    }

    /// @notice An exact amount in ETH, without zeros at the end: "1 ETH", "0.01 ETH".
    function etherText(uint256 amount) internal pure returns (string memory) {
        string memory whole = Strings.toString(amount / 1 ether);
        uint256 rest = amount % 1 ether;
        if (rest == 0) return string.concat(whole, " ETH");
        uint256 length = 18;
        while (rest % 10 == 0) {
            rest /= 10;
            --length;
        }
        bytes memory digits = new bytes(length);
        while (length != 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            digits[--length] = bytes1(uint8(48 + rest % 10)); // a single digit
            rest /= 10;
        }
        return string.concat(whole, ".", string(digits), " ETH");
    }

    /// @dev What the EntryPoint can take from the vault at most, rounded up to six decimals.
    function _maxFee(PackedUserOperation calldata userOp) private pure returns (string memory) {
        if (userOp.paymasterAndData.length != 0) return "0 ETH, a paymaster pays";
        uint256 gas = userOp.unpackVerificationGasLimit() + userOp.unpackCallGasLimit() + userOp.preVerificationGas;
        uint256 unit = 1e12;
        return etherText(Math.ceilDiv(gas * userOp.unpackMaxFeePerGas(), unit) * unit);
    }
}

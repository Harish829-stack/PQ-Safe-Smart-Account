// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {BaseAccount, PackedUserOperation} from "account-abstraction/contracts/core/BaseAccount.sol";
import {SIG_VALIDATION_FAILED, SIG_VALIDATION_SUCCESS} from "account-abstraction/contracts/core/Helpers.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ISigVerifier} from "InterfaceVerifier/IVerifier.sol";
import {Algorithm, Algorithms} from "../v2/Algorithms.sol";
import {IPQKeys} from "./PQKeys.sol";
import {IVaultChanges, VaultMessages} from "./VaultMessages.sol";

/// @dev What a vault takes from its factory. None of it can change.
interface IVaultConfig {
    function verifierOf(Algorithm algorithm) external view returns (ISigVerifier);
    function pqKeys() external view returns (IPQKeys);
}

/**
 * @title PQVaultV3
 * @notice An ERC-4337 (EntryPoint v0.9) account whose every operation needs two signatures over the same EIP-712 message:
 *         ECDSA secp256k1 and one post-quantum algorithm. Both keys can be replaced without a new address.
 *         TESTNET ONLY: the post-quantum verifiers are unaudited.
 * @dev    There is no owner bypass, admin, upgrade or pause. {changeAlgorithm} and {changeOwner} are operations like any
 *         other, so each needs both CURRENT signatures. They are no recovery: losing either key locks the vault for good.
 *
 *         Compared with version 2, the vault derives the verifier's form of a post-quantum key itself, its keys sign a
 *         message that a wallet can show ({VaultMessages}) instead of the `userOpHash`, and the ECDSA owner can change.
 *
 *         `userOp.signature = abi.encode(bytes ecdsaSignature, bytes pqSignature, bytes pqKey)`, where the last two are in
 *         the form that the algorithm's verifier takes. See {Algorithms}.
 *
 *         Every vault is a minimal proxy (ERC-1167) for the one copy of this contract that the factory made. A proxy like
 *         that has its target in its code, so nobody can change what a vault does.
 */
contract PQVaultV3 is BaseAccount, EIP712, IVaultChanges {
    using Algorithms for Algorithm;

    /// @dev r || s || v. The 64-byte EIP-2098 form is refused.
    uint256 private constant ECDSA_SIGNATURE_BYTES = 65;

    IEntryPoint private immutable _ENTRY_POINT;

    /// @notice The factory, whose fixed list says which verifiers a vault can use.
    IVaultConfig public immutable config;

    /// @notice The address that the ECDSA signature must recover to. Zero in the copy that the proxies use.
    address public ecdsaOwner;

    /// @notice How often a key of this vault was replaced, of either kind. It is part of every signed message.
    uint64 public keyVersion;

    /// @notice The current post-quantum algorithm.
    Algorithm public algorithm;

    /// @notice The verifier of the current algorithm.
    ISigVerifier public pqVerifier;

    /// @notice keccak256 of the current post-quantum key, in the verifier's form. The key comes with each operation.
    bytes32 public pqKeyId;

    /**
     * @notice Emitted once per operation, during validation, after BOTH signatures verified. The same event as in the
     *         versions before.
     * @dev Any contract can emit this event. It proves something only when the emitter was created by the known factory.
     */
    event HybridSignatureVerified(
        bytes32 indexed userOpHash,
        bytes32 indexed pqKeyId,
        address indexed ecdsaSigner,
        address pqVerifier,
        bytes32 ecdsaSignatureHash,
        bytes32 pqSignatureHash
    );

    /// @notice `publicKey` is the new key as its standard encodes it. The vault derived `newKeyId` from it.
    event AlgorithmChanged(
        Algorithm indexed previousAlgorithm,
        Algorithm indexed newAlgorithm,
        bytes32 indexed newKeyId,
        uint64 keyVersion,
        bytes publicKey
    );

    event OwnerChanged(address indexed previousOwner, address indexed newOwner, uint64 keyVersion);

    error NotFromFactory();
    error AlreadyInitialized();
    error ZeroOwner();
    error SameKey();
    error SameOwner();
    error NewKeySignatureInvalid();
    error NewOwnerSignatureInvalid();

    /// @dev Made once, by the factory. This copy has no key, so it accepts no operation.
    constructor(IEntryPoint entryPoint_, IVaultConfig config_) EIP712("PQ Vault", "3") {
        _ENTRY_POINT = entryPoint_;
        config = config_;
    }

    /**
     * @notice Gives a new vault its keys. Only the factory can call it, in the transaction that creates the vault.
     * @param publicKey The post-quantum key as its standard encodes it.
     */
    function initialize(address ecdsaOwner_, Algorithm algorithm_, bytes calldata publicKey) external {
        if (msg.sender != address(config)) revert NotFromFactory();
        if (pqKeyId != 0) revert AlreadyInitialized();
        if (ecdsaOwner_ == address(0)) revert ZeroOwner();
        ecdsaOwner = ecdsaOwner_;
        algorithm = algorithm_;
        pqVerifier = config.verifierOf(algorithm_);
        pqKeyId = keccak256(config.pqKeys().verifierKey(algorithm_, publicKey));
    }

    /// @notice Accepts ETH from anyone.
    receive() external payable {}

    /**
     * @notice Replaces the post-quantum algorithm, its key, or both. The address, the ETH and the ECDSA owner stay.
     * @dev    Only the EntryPoint can call this, so both CURRENT keys have approved it. The new key has to sign as well,
     *         which proves that somebody holds it. Otherwise a mistake here would lock the vault.
     * @param newAlgorithm    The algorithm to use from the next operation on.
     * @param publicKey       The new key as its standard encodes it.
     * @param newKeySignature The new key's signature over {newKeyHash}, in the verifier's form.
     */
    function changeAlgorithm(Algorithm newAlgorithm, bytes calldata publicKey, bytes calldata newKeySignature)
        external
    {
        _requireFromEntryPoint();
        bytes memory newKey = config.pqKeys().verifierKey(newAlgorithm, publicKey);
        bytes32 newKeyId = keccak256(newKey);
        if (newKeyId == pqKeyId) revert SameKey();
        ISigVerifier newVerifier = config.verifierOf(newAlgorithm);
        if (
            newKeySignature.length != newAlgorithm.signatureBytes()
                || newVerifier.verify(newKey, newKeyHash(newAlgorithm, publicKey), newKeySignature)
                    != ISigVerifier.verify.selector
        ) revert NewKeySignatureInvalid();

        emit AlgorithmChanged(algorithm, newAlgorithm, newKeyId, ++keyVersion, publicKey);
        algorithm = newAlgorithm;
        pqVerifier = newVerifier;
        pqKeyId = newKeyId;
    }

    /**
     * @notice Replaces the ECDSA owner, for example after its key leaked. The address, the ETH and the post-quantum key
     *         stay.
     * @dev    Only the EntryPoint can call this, so both CURRENT keys have approved it. The new owner has to sign as well,
     *         so that a wrong address can't lock the vault.
     *
     *         This does not make ECDSA safe from quantum computers. Every ECDSA signature, this one included, reveals the
     *         public key that such a computer needs. The post-quantum key is what protects against them.
     * @param newOwnerSignature The new owner's signature over {newOwnerHash}.
     */
    function changeOwner(address newOwner, bytes calldata newOwnerSignature) external {
        _requireFromEntryPoint();
        if (newOwner == ecdsaOwner) revert SameOwner();
        // `tryRecover` accepts 65 bytes only, and never returns the zero address without an error.
        (address signer, ECDSA.RecoverError recoverError,) = ECDSA.tryRecover(newOwnerHash(newOwner), newOwnerSignature);
        if (recoverError != ECDSA.RecoverError.NoError || signer != newOwner) revert NewOwnerSignatureInvalid();

        emit OwnerChanged(ecdsaOwner, newOwner, ++keyVersion);
        ecdsaOwner = newOwner;
    }

    /// @notice What both keys sign for this operation: the EIP-712 hash of its message in {VaultMessages}.
    function operationHash(PackedUserOperation calldata userOp, bytes32 userOpHash) public view returns (bytes32) {
        return _hashTypedDataV4(VaultMessages.operation(userOp, userOpHash, keyVersion));
    }

    /// @notice What a new key signs for {changeAlgorithm}. It is good for the next change of this vault only.
    function newKeyHash(Algorithm newAlgorithm, bytes calldata publicKey) public view returns (bytes32) {
        return _hashTypedDataV4(VaultMessages.newKey(newAlgorithm, publicKey, keyVersion));
    }

    /// @notice What a new owner signs for {changeOwner}. It is good for the next change of this vault only.
    function newOwnerHash(address newOwner) public view returns (bytes32) {
        return _hashTypedDataV4(VaultMessages.newOwner(newOwner, keyVersion));
    }

    /// @inheritdoc BaseAccount
    function entryPoint() public view override returns (IEntryPoint) {
        return _ENTRY_POINT;
    }

    /**
     * @dev Returns SIG_VALIDATION_FAILED for a wrong signature, so that the EntryPoint rejects the operation (AA24).
     *      A malformed signature and a call without a message revert, which the EntryPoint rejects as well (AA23).
     *      It reads only the vault's own storage, as ERC-7562 asks.
     */
    function _validateSignature(PackedUserOperation calldata userOp, bytes32 userOpHash)
        internal
        override
        returns (uint256 validationData)
    {
        (bytes memory ecdsaSignature, bytes memory pqSignature, bytes memory pqKey) =
            abi.decode(userOp.signature, (bytes, bytes, bytes));
        (ISigVerifier verifier, Algorithm current, bytes32 keyId) = (pqVerifier, algorithm, pqKeyId);

        // The verifiers do not check that a key is honest: for some keys anyone can sign anything. A valid result means
        // something only because this vault derived exactly these key bytes itself. Never remove this comparison.
        if (
            ecdsaSignature.length != ECDSA_SIGNATURE_BYTES || pqSignature.length != current.signatureBytes()
                || pqKey.length != current.keyBytes() || keccak256(pqKey) != keyId
        ) return SIG_VALIDATION_FAILED;

        bytes32 hash = operationHash(userOp, userOpHash);

        // OpenZeppelin refuses a high `s` and an invalid `v`.
        (address signer, ECDSA.RecoverError recoverError,) = ECDSA.tryRecover(hash, ecdsaSignature);
        bool ecdsaValid = recoverError == ECDSA.RecoverError.NoError && signer == ecdsaOwner;

        // Runs even when ECDSA failed. A bundler estimates gas with a sample signature, and an early return would hide
        // the cost of this call from it.
        bool pqValid = verifier.verify(pqKey, hash, pqSignature) == ISigVerifier.verify.selector;

        if (!(ecdsaValid && pqValid)) return SIG_VALIDATION_FAILED;

        emit HybridSignatureVerified(
            userOpHash, keyId, signer, address(verifier), keccak256(ecdsaSignature), keccak256(pqSignature)
        );
        return SIG_VALIDATION_SUCCESS;
    }
}
